import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";
import { Isolation } from "../server/isolation";
import { Journal } from "../server/journal";

const run = promisify(execFile);

test("missing state leaves the launch unwrapped", async () => {
  const isolation = new Isolation();
  assert.equal(isolation.state, "off");
  await isolation.configure(true, undefined);
  assert.equal(isolation.state, "unavailable");
  assert.equal(isolation.forLaunch("workspace"), undefined);
});

test("Bubblewrap hides the journal and falls back when the mask disappears before launch", async t => {
  const home = await mkdtemp(join(tmpdir(), "vault-isolation-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const journal = await Journal.open(home);
  await journal.save(await journal.load());
  const file = join(journal.directory, "leases.json");
  const isolation = new Isolation();
  await isolation.configure(true, home);
  if (isolation.state === "unavailable") {
    assert.equal(isolation.forLaunch("workspace"), undefined);
    t.skip("Bubblewrap or user namespaces unavailable");
    return;
  }
  assert.equal(isolation.forLaunch("workspace", ["/bin/true"]), undefined);
  const [shell, ...prefix] = isolation.forLaunch("workspace")!;
  await run("/bin/sh", ["-c", 'test -r "$1"', "sh", file]);
  await run(shell, [...prefix, "/bin/sh", "-c", 'test ! -e "$1"', "sh", file]);
  await assert.rejects(run(shell, [...prefix, "/bin/sh", "-c", "exit 23"]), { code: 23 });
  await rename(journal.directory, journal.directory + "-moved");
  assert.equal(isolation.forLaunch("workspace"), undefined);
  assert.equal((await run(shell, [...prefix, "/bin/sh", "-c", "printf ready"])).stdout, "ready");
});
