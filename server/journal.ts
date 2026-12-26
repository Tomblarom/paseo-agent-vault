import { randomUUID } from "node:crypto";
import { mkdir, lstat, open, realpath, rename, unlink } from "node:fs/promises";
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
});
export type Lease = z.output<typeof leaseSchema>;
const noticeSchema = z.object({
  id: z.string().uuid(),
  workspaceId: z.string(),
  kind: z.enum(["approved", "extended"]),
});
export type Notice = z.output<typeof noticeSchema>;

function ownerOnly(stat: { uid: number; mode: number }, checkMode: boolean) {
  const uid = process.getuid?.();
  return uid === undefined || (stat.uid === uid && (!checkMode || (stat.mode & 0o077) === 0));
}

const journalSchema = z.object({
  version: z.literal(1),
  active: z.array(leaseSchema),
  pending: z.array(leaseSchema),
  notices: z.array(noticeSchema).default([]),
});
export type JournalState = z.output<typeof journalSchema>;

export class Journal {
  private constructor(readonly directory: string) {}

  static async open(home: string): Promise<Journal> {
    const parent = path.join(await realpath(home), "plugin-data");
    const directory = path.join(parent, "agent-vault");
    for (const target of [parent, directory]) {
      await mkdir(target, { mode: 0o700 }).catch(error => {
        if (error.code !== "EEXIST") throw error;
      });
      const stat = await lstat(target);
      if (!stat.isDirectory() || !ownerOnly(stat, target === directory)) throw new Error("Unsafe journal directory");
    }
    return new Journal(directory);
  }

  async load(): Promise<JournalState> {
    const name = path.join(this.directory, "leases.json");
    const file = await (async () => {
      const entry = await lstat(name);
      if (!entry.isFile()) throw new Error("Unsafe journal file");
      return open(name, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    })().catch(error => {
      if (error.code !== "ENOENT") throw error;
      return null;
    });
    if (!file) return { version: 1, active: [], pending: [], notices: [] };
    try {
      const stat = await file.stat();
      if (!stat.isFile() || !ownerOnly(stat, true) || stat.nlink !== 1 ||
          stat.size > 4_194_304) throw new Error("Unsafe journal file");
      return journalSchema.parse(JSON.parse(await file.readFile("utf8")));
    } finally {
      await file.close();
    }
  }

  async save(state: JournalState): Promise<void> {
    const staged = path.join(this.directory, ".leases-" + randomUUID());
    const file = await open(staged, "wx", 0o600);
    try {
      await file.writeFile(JSON.stringify(state) + "\n");
      await file.sync();
      await file.close();
      await rename(staged, path.join(this.directory, "leases.json"));
      if (process.platform !== "win32") {
        const parent = await open(this.directory, constants.O_RDONLY | constants.O_DIRECTORY);
        try {
          await parent.sync();
        } finally {
          await parent.close();
        }
      }
    } finally {
      await file.close().catch(() => undefined);
      await unlink(staged).catch(() => undefined);
    }
  }
}
