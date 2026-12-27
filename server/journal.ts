import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { link, mkdir, lstat, open, readdir, realpath, rename, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { endpointsSchema, serviceSchema } from "./network";

const leaseSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string().min(1).max(256),
  token: z.string().regex(/^agv_[A-Za-z0-9_-]{20,512}$/),
  site: endpointsSchema,
  services: z.array(serviceSchema).max(250),
  softAt: z.number(),
  hardAt: z.number(),
  expiresAt: z.number(),
  reminderAt: z.number().nullable(),
  reminded: z.boolean(),
  bundle: z.string().max(64).nullable().optional(),
}).refine(lease => lease.softAt <= lease.hardAt && lease.hardAt <= lease.expiresAt);
export type Lease = z.output<typeof leaseSchema>;
const noticeSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string(),
  kind: z.enum(["approved", "extended"]),
});
export type Notice = z.output<typeof noticeSchema>;

function ownerOnly(stat: { uid: number; mode: number }, forbidden: number) {
  const uid = process.getuid?.();
  return uid === undefined || (stat.uid === uid && (stat.mode & forbidden) === 0);
}

const sizeLimit = 4_194_304;
const journalSchema = z.object({
  version: z.literal(1),
  active: z.array(leaseSchema),
  pending: z.array(leaseSchema),
  notices: z.array(noticeSchema).default([]),
});
export type JournalState = z.output<typeof journalSchema>;

export class Journal {
  private constructor(readonly directory: string, private readonly device: number, private readonly inode: number) {}

  private async checkDirectory() {
    const stat = await lstat(this.directory);
    if (!stat.isDirectory() || !ownerOnly(stat, 0o077) || stat.dev !== this.device ||
        stat.ino !== this.inode || await realpath(this.directory) !== this.directory) {
      throw new Error("Unsafe journal directory");
    }
  }

  static async open(home: string): Promise<Journal> {
    const parent = path.join(await realpath(home), "plugin-data");
    const directory = path.join(parent, "agent-vault");
    for (const target of [parent, directory]) {
      await mkdir(target, { mode: 0o700 }).catch(error => {
        if (error.code !== "EEXIST") throw error;
      });
      const stat = await lstat(target);
      if (!stat.isDirectory() || !ownerOnly(stat, target === directory ? 0o077 : 0o022)) throw new Error("Unsafe journal directory");
    }
    const stat = await lstat(directory);
    return new Journal(directory, stat.dev, stat.ino);
  }

  async claim(): Promise<() => Promise<void>> {
    await this.checkDirectory();
    // Two runtime IDs in the same daemon home must not open independent brokers
    // over the same journal. The OS arbitrates ownership on bind.
    const key = createHash("sha256").update(this.directory).digest("hex").slice(0, 32);
    const name = "paseo-vault-" + key;
    const endpoint = process.platform === "linux" ? "\0" + name
      : process.platform === "win32" ? "\\\\.\\pipe\\" + name : path.join(tmpdir(), name);
    const server = createServer(socket => { socket.destroy(); });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(endpoint, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    server.unref();
    return () => new Promise(resolve => { server.close(() => resolve()); });
  }

  async load(): Promise<JournalState> {
    await this.checkDirectory();
    return await this.read("leases.json") ?? { version: 1, active: [], pending: [], notices: [] };
  }

  async loadApprovalPins(): Promise<unknown> {
    await this.checkDirectory();
    // The exclusive publish briefly gives the file a second link. A crash
    // between link and unlink can leave both names pointing at the same pins.
    return this.readJson("approval.json", 16_384, 2);
  }

  async createApprovalPins(pins: unknown, current = () => true): Promise<boolean> {
    await this.checkDirectory();
    const data = JSON.stringify(pins) + "\n";
    if (Buffer.byteLength(data) > 16_384) throw new Error("Approval file size limit exceeded");
    const staged = path.join(this.directory, ".approval-" + randomUUID());
    const file = await open(staged, "wx", 0o600);
    try {
      await file.writeFile(data);
      await file.sync();
      await file.close();
      if (!current()) return false;
      // Publish a complete file exclusively, including against a concurrent host write.
      await link(staged, path.join(this.directory, "approval.json"));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw error;
    } finally {
      await file.close().catch(() => undefined);
      await unlink(staged);
      await this.syncDirectory();
    }
  }

  async recover(): Promise<JournalState> {
    const state = await this.load();
    const pending = new Map(state.pending.map(lease => [lease.token, lease]));
    const active = new Map(state.active.map(lease => [lease.token, lease]));
    const stages = (await readdir(this.directory)).filter(name => /^\.leases-[a-f0-9-]{36}$/.test(name));
    for (const stage of stages) {
      const staged = await this.read(stage).catch(error => {
        if (error instanceof SyntaxError) return null; // Interrupted before a complete write.
        throw error;
      });
      // A prepared revoke takes precedence over an older active record. A prepared
      // approval alone can never enable a new lease.
      for (const lease of staged?.pending ?? []) {
        active.delete(lease.token);
        if (!pending.has(lease.token)) pending.set(lease.token, lease);
      }
      for (const lease of staged?.active ?? []) {
        if (!active.has(lease.token) && !pending.has(lease.token)) pending.set(lease.token, lease);
      }
    }
    state.active = [...active.values()];
    state.pending = [...pending.values()];
    if (stages.length) {
      await this.save(state);
      for (const stage of stages) await unlink(path.join(this.directory, stage));
    }
    return state;
  }

  private async read(filename: string): Promise<JournalState | null> {
    const value = await this.readJson(filename, sizeLimit);
    if (value === undefined) return null;
    const parsed = journalSchema.safeParse(value);
    if (!parsed.success) throw new Error("Invalid journal format");
    return parsed.data;
  }

  private async readJson(filename: string, maximumBytes: number, maximumLinks = 1): Promise<unknown> {
    const name = path.join(this.directory, filename);
    const file = await (async () => {
      const entry = await lstat(name);
      if (!entry.isFile()) throw new Error("Unsafe journal file");
      return open(name, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    })().catch(error => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (!file) return undefined;
    try {
      const stat = await file.stat();
      if (!stat.isFile() || !ownerOnly(stat, 0o077) || stat.nlink > maximumLinks ||
          stat.size > maximumBytes) throw new Error("Unsafe journal file");
      const contents = await file.readFile("utf8");
      try { return JSON.parse(contents); } catch { throw new SyntaxError("Incomplete journal data"); }
    } finally {
      await file.close();
    }
  }

  async save(state: JournalState): Promise<void> {
    await this.checkDirectory();
    const data = JSON.stringify(state) + "\n";
    if (Buffer.byteLength(data) > sizeLimit) throw new Error("Journal size limit exceeded");
    const staged = path.join(this.directory, ".leases-" + randomUUID());
    const file = await open(staged, "wx", 0o600);
    let prepared = false;
    try {
      await file.writeFile(data);
      await file.sync();
      prepared = true;
      await file.close();
      await rename(staged, path.join(this.directory, "leases.json"));
      await this.syncDirectory();
    } finally {
      await file.close().catch(() => undefined);
      if (!prepared) await unlink(staged).catch(() => undefined);
    }
  }

  private async syncDirectory() {
    if (process.platform === "win32") return;
    const parent = await open(this.directory, constants.O_RDONLY | constants.O_DIRECTORY | (constants.O_NOFOLLOW ?? 0));
    try { await parent.sync(); } finally { await parent.close(); }
  }
}
