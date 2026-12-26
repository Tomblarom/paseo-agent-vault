import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { access, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { PluginLaunchWrap } from "@getpaseo/plugin/server";
import { Journal } from "./journal";

const run = promisify(execFile);

export class Isolation {
  private wrap?: PluginLaunchWrap;
  private generation = 0;
  state: "off" | "checking" | "available" | "unavailable" = "off";
  private enabled = false;

  async configure(enabled: boolean, home: string | undefined) {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    const generation = ++this.generation;
    this.wrap = undefined;
    this.state = enabled ? "checking" : "off";
    if (!enabled) return;
    try {
      if (!home || process.platform !== "linux") throw new Error("Linux required");
      const executable = await findBwrap();
      const directory = (await Journal.open(home)).directory;
      const uid = process.getuid?.();
      const runDirectory = uid === undefined ? undefined : "/run/user/" + uid;
      const args = [
        "--die-with-parent", "--unshare-user", "--unshare-pid",
        "--bind", "/", "/", "--proc", "/proc", "--dev", "/dev",
        "--tmpfs", directory, "--remount-ro", directory,
      ];
      if (runDirectory && existsSync(runDirectory)) args.push("--tmpfs", runDirectory);
      if (existsSync("/run/docker.sock")) args.push("--ro-bind", "/dev/null", "/run/docker.sock");
      args.push("--");
      await run(executable, [...args, "/bin/sh", "-c", "test -c /dev/null && printf '' >/dev/null"], { timeout: 2500 });
      if (this.generation === generation) {
        this.wrap = [executable, ...args];
        this.state = "available";
      }
    } catch {
      if (this.generation === generation) this.state = "unavailable";
    }
  }

  forLaunch(workspaceId: string | null, existing?: PluginLaunchWrap): PluginLaunchWrap | undefined {
    return workspaceId && !existing ? this.wrap : undefined;
  }
}

async function findBwrap(): Promise<string> {
  const candidates = (process.env.PATH ?? "").split(path.delimiter)
    .filter(directory => path.isAbsolute(directory));
  for (const directory of candidates) {
    const executable = path.join(directory, "bwrap");
    try {
      await access(executable, constants.X_OK);
      return await realpath(executable);
    } catch {
      continue;
    }
  }
  throw new Error("Bubblewrap unavailable");
}
