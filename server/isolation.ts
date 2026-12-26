import { execFile } from "node:child_process";
import { lstatSync } from "node:fs";
import { access, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { PluginLaunchWrap } from "@getpaseo/plugin/server";
import { Journal } from "./journal";

const run = promisify(execFile);

// The marker is written inside the namespace just before exec. A provider's own
// failure must never trigger a second launch outside the namespace.
const launch = `
executable=$1
directory=$2
shift 2
if [ -x "$executable" ] && [ -d "$directory" ] && [ ! -L "$directory" ]; then
  marker=$(/usr/bin/mktemp -d /tmp/paseo-vault-launch.XXXXXXXX 2>/dev/null)
  if [ -n "$marker" ]; then
    trap '/bin/rm -rf -- "$marker"' EXIT
    "$executable" --die-with-parent --unshare-user --unshare-pid \
      --bind / / --proc /proc --dev /dev --tmpfs "$directory" --remount-ro "$directory" \
      -- /bin/sh -c ': > "$1/started" || exit 125; shift; exec "$@"' sh "$marker" "$@"
    result=$?
    if [ -f "$marker/started" ]; then exit "$result"; fi
    /bin/rm -rf -- "$marker"
    trap - EXIT
  fi
fi
exec "$@"
`;

export class Isolation {
  private wrap?: PluginLaunchWrap;
  private generation = 0;
  private paths?: { executable: string; journal: string };
  state: "off" | "checking" | "available" | "unavailable" = "off";
  private enabled = false;

  async configure(enabled: boolean, home: string | undefined) {
    if (enabled === this.enabled && this.state !== "unavailable") return;
    this.enabled = enabled;
    const generation = ++this.generation;
    this.wrap = undefined;
    this.paths = undefined;
    this.state = enabled ? "checking" : "off";
    if (!enabled) return;
    try {
      if (!home || process.platform !== "linux") throw new Error("Linux required");
      const executable = await findBwrap();
      const directory = (await Journal.open(home)).directory;
      await run(executable, [
        "--die-with-parent", "--unshare-user", "--unshare-pid", "--bind", "/", "/",
        "--proc", "/proc", "--dev", "/dev", "--tmpfs", directory, "--remount-ro", directory,
        "--", "/bin/sh", "-c", 'test -c /dev/null && test ! -e "$1/leases.json"', "sh", directory,
      ], { timeout: 2500 });
      if (this.generation === generation) {
        this.wrap = ["/bin/sh", "-c", launch, "sh", executable, directory];
        this.paths = { executable, journal: directory };
        this.state = "available";
      }
    } catch {
      if (this.generation === generation) this.state = "unavailable";
    }
  }

  forLaunch(workspaceId: string | null, existing?: PluginLaunchWrap): PluginLaunchWrap | undefined {
    if (!workspaceId || existing || !this.paths || !this.wrap) return;
    try {
      if (!lstatSync(this.paths.executable).isFile() || !lstatSync(this.paths.journal).isDirectory()) {
        this.state = "unavailable";
        return;
      }
      return this.wrap;
    } catch {
      this.state = "unavailable";
      return;
    }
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
