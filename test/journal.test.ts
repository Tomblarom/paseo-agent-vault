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

test("recovery treats a complete uncommitted stage as revoke-only", async () => {
  const { randomBytes, randomUUID } = await import("node:crypto");
  const { writeFile } = await import("node:fs/promises");
  const home = await mkdtemp(join(tmpdir(), "vault-journal-stage-"));
  try {
    const journal = await Journal.open(home);
    const token = () => ["agv", randomBytes(24).toString("hex")].join("_");
    const lease = {
      id: randomUUID(), workspaceId: "workspace", token: token(),
      site: { vault: "https://vault.example.com", proxy: "http://127.0.0.1:17323" },
      services: [], softAt: Date.now() + 1000, hardAt: Date.now() + 2000, expiresAt: Date.now() + 3000,
      reminderAt: null, reminded: false,
    };
    const empty = await journal.load();
    await journal.save({ ...empty, active: [lease] });
    const candidate = { ...lease, id: randomUUID(), token: token() };
    const staged = join(journal.directory, ".leases-" + randomUUID());
    await writeFile(staged, JSON.stringify({ ...empty, active: [candidate], pending: [lease] }), { mode: 0o600 });
    const recovered = await journal.recover();
    assert.equal(recovered.active.length, 0);
    assert.deepEqual(recovered.pending.map(item => item.id), [lease.id, candidate.id]);
    assert.deepEqual((await journal.load()).pending.map(item => item.id), [lease.id, candidate.id]);
    await assert.rejects(stat(staged), { code: "ENOENT" });
  } finally { await rm(home, { recursive: true }); }
});

test("only one broker can own a journal at a time", async () => {
  const home = await mkdtemp(join(tmpdir(), "vault-journal-owner-"));
  try {
    const journal = await Journal.open(home);
    const duplicate = await Journal.open(home);
    const release = await journal.claim();
    try {
      await assert.rejects(duplicate.claim(), { code: "EADDRINUSE" });
    } finally { await release(); }
    const releaseDuplicate = await duplicate.claim();
    await releaseDuplicate();
  } finally { await rm(home, { recursive: true }); }
});
