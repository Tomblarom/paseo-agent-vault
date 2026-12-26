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
  Paseo reported the plugin running after install, reload and daemon restart.
- The bundled Paseo web app rendered the English approval panel in a wide viewport,
  a compact viewport, and dark mode. The captured area is the live panel with
  example endpoints and an empty paste field. App-side trust was granted for this
  plugin only in the isolated browser profile.

## Git installation and listing

A clean local Git clone with no `node_modules` was installed from its pinned revision.
Paseo's managed build installed the locked runtime dependencies and the plugin reached
`running`. It reloaded successfully and passed the malformed-input RPC check again.
The public npm audit reported zero production advisories in the locked tree.

The listing declares the three English panel captures and keeps host SDK packages
in development dependencies. The overview describes setup, data destinations,
provider exposure and operational limits. The registry source would be the public Git
repository at the reviewed revision, with Workspaces as a matching category.
Repository creation, submission and publication are pending.

## Coverage limits

The transport and state-machine tests use scripted responses and a controlled clock.
They do not reproduce the behavior of paid providers or native mobile app builds.
The earlier provider runs are historical reports, not part of this verification.
The underlying Vault proxy's timing can vary with its poll interval. See
[design](design.md) and [security review](security-review.md) for trust boundaries.
