# Verification

The independent review used Paseo 0.22.4 with a fresh daemon home and loopback listener,
Infisical Agent Vault's disposable Compose fixture, and an isolated Chromium profile.
No model-provider credentials were installed or used.

## Reproduced checks

- TypeScript typecheck and automated tests cover cross-workspace refusal, default
  deadlines, pagination, unknown and running work, in-flight calls, hard cutoff,
  a concurrent revoke during approval, recovery at the original deadlines,
  failed Vault checks, and pending revocation retry.
- Journal tests cover owner-only permissions, symlink rejection and recovery of a
  complete interrupted update as revoke-only. Linux isolation tests verify that
  a wrapped command cannot read the journal through its normal path and that a
  missing mount falls back to the original command. A wrapped command's own
  nonzero exit status is preserved.
- HTTP and MCP transport tests use bounded local test dispatchers. They check
  redirect refusal, response size, MCP discovery filtering, session termination,
  and credential-safe outputs. Tests generate non-issued markers in memory.
- A live Paseo SDK check invoked the installed approval RPC with malformed,
  oversized and invalid synthetic input. Responses were fixed errors. The exact
  marker was absent from returned results, plugin logs and the isolated daemon log.
  Paseo reported the plugin running after install, reload and daemon restart. A separate
  fixture plugin failed during activation and the daemon still opened a workspace terminal.
- The disposable Vault and proxy passed the fixture smoke check for unauthenticated
  refusal, finite expiry discovery, CA verification, protected HTTP and MCP calls,
  and effective self-revocation. The installed plugin independently approved a
  fresh disposable session by RPC. Its transport functions completed both protected
  requests. A different workspace remained unapproved. Both plugin reload and daemon
  restart preserved the deadlines, and plugin revocation reached the disposable Vault.
  The real session credential and its proxy encoding were absent from the returned
  results and the reviewed Paseo, Vault, proxy and upstream logs.
- The bundled Paseo web app rendered the English approval panel in a wide viewport,
  a compact viewport, and dark mode. The captured area is the live panel with
  example endpoints and an empty paste field. App-side trust was granted for this
  plugin only in the isolated browser profile.

## Git installation and listing

A clean local Git clone with no `node_modules` was installed from its pinned revision.
Paseo's managed build installed the locked runtime dependencies and the plugin reached
`running`. It reloaded successfully and passed the malformed-input RPC check again.
The public npm audit reported zero production advisories in the locked tree. The full
developer tree reported one low and five moderate advisories in the Paseo SDK's
development dependencies and their transitive packages.

The listing declares the three English panel captures and keeps host SDK packages
in development dependencies. The overview describes setup, data destinations,
provider exposure and operational limits. The registry source would be the public Git
repository at the reviewed revision, with Workspaces as a matching category.
The publication tree and reachable Git objects were checked for private host
details, paths and credential material. All dependency tarballs resolve to the
public npm registry. The replaced screenshot objects are absent from Git storage.
Repository creation, submission and publication are pending.

## Coverage limits

The automated transport and state-machine tests use scripted responses and a
controlled clock. The live transport check called the broker's network functions
directly. Provider delivery and native mobile app builds were outside this run.
The dated real-agent rerun below is separate from the independent review.
The underlying Vault proxy's timing can vary with its poll interval. See
[design](design.md) and [security review](security-review.md) for trust boundaries.

## 2026-12-26 release-candidate run

Tested code commit `36be0b1` on a fresh isolated Paseo 0.22.4 daemon with the
disposable Infisical v0.167.31 server and 0.46.4 proxy. One Claude Haiku 4.5
agent and one Codex GPT-5.6 Luna agent stayed in the same workspace throughout.
The fixture used Claude's `bypassPermissions` and Codex's `full-access` mode
for its short commands. The holds wrote disposable start and finish markers.

- Both agents' HTTP tool calls were refused without approval and returned the
  protected fixture response after approval.
- With a one-minute soft window and one minute of grace, both work commands
  started before the soft deadline and were still running when the workspace
  entered the draining state. Both agents then successfully made protected
  calls in those turns. A future heartbeat supplied idle inventory for each
  agent. After the turns finished, access was withdrawn before the hard cutoff.
- Manual revoke took place after both work commands started and before either
  finished. Both commands finished and both protected calls were refused.
  A fresh approval restored the protected calls on the same agents without a
  daemon restart or plugin reload.
- The real web app supplied the three active-approval panel captures. Each
  shows sample services and remaining time, an empty paste field, and the
  default 5 h window and 2 h grace. The capture excludes the surrounding host
  and workspace chrome.
- Suspending the disposable Vault API paused the lease. The web panel showed
  **Access paused** and both agents received the pause refusal. After the API
  returned, both agents made protected calls on the existing approval and its
  hard deadline matched the pre-outage value. A second outage lasted through
  the hard cutoff. After service returned, both agents' protected calls were
  refused and the journal had no active or pending lease.
- Typecheck and all 16 tests passed. The test run scanned tracked files, Git
  history and isolated test output for credential bytes and text identifiers.
  That scan could not detect text rendered into screenshots.
- The desktop and dark captures were retaken from an active disposable approval.
  The pointer was moved away, focus was cleared, and the panel was captured after
  a delay. All four release PNGs were then opened and inspected in full in an
  image viewer. The three panels show sample services, loopback addresses,
  remaining time, and empty token fields. No hover cards, machine names, local
  paths, or account details were visible. The fourth PNG is the shield icon.

## Public release smoke test

Installed [v0.1.0](https://github.com/Tomblarom/paseo-agent-vault/releases/tag/v0.1.0)
(`b3b8fbd96a2caf29c6b32155939757992e2c61d5`) on a fresh isolated Paseo 0.22.4 daemon using the public Git source
with `--ref v0.1.0`. The managed build installed the locked production
dependencies and Paseo reported the plugin running.

Against a fresh disposable Infisical instance, the plugin approved a finite
session. A Codex GPT-5.6 Luna agent called the protected HTTP fixture and
received the expected response. Revocation returned the workspace to
unapproved and cleared the pending journal entry.

GitHub rendered the README and served all four PNGs byte-for-byte as reviewed.

Registry intake: [Agent Vault submission](https://github.com/getpaseo/plugins/issues/7474).
