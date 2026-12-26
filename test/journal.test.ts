import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat, symlink, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Journal } from "../server/journal";

test("persists durable data in an owner-only file and rejects a symlink", async () => {
  const home = await mkdtemp(join(tmpdir(), "vault-journal-"));
  try {
    const journal = await Journal.open(home);
    const state = await journal.load();
    await journal.save(state);
    const file = join(journal.directory, "leases.json");
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.deepEqual(await journal.load(), state);
    await unlink(file);
    await symlink(join(home, "other-file"), file);
    await assert.rejects(journal.load());
  } finally { await rm(home, { recursive: true }); }
});
