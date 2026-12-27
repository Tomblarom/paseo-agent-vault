# Changelog

## 0.2.1

- Run the session scan on every healthy guard cycle before sending a success heartbeat.
- Continue revoking confirmed over-long sessions if delivery receipts are unavailable.

## 0.2.0

- Add workspace approval and renewal through OAuth device authorization with a supported passkey provider.
- Show the requested access bundle, duration and user code before approval. Keep manual session-token paste as a collapsed option.
- Reject and revoke newly submitted sessions with more time left than the configured maximum. Preserve existing lease deadlines during upgrades.
- Lock connection settings once in Paseo before starting new approvals, including token paste. Administrators can pre-provision the lock on the host.
- Add connection checks, English and German approval labels, and an optional standalone Agent Vault session guard. The guard in this release skipped session checks in its normal process. Use v0.2.1 or later for the guard.
- Bound repeated device starts and notifications, tie cancellation to the displayed request, and enforce a two-hour grace ceiling for new approvals.
- Verify minted session metadata against discovery and retain rejected credentials for revocation retries.

## 0.1.0

- Added workspace-scoped manual approvals for Infisical Agent Vault HTTPS APIs and Streamable HTTP MCP tools.
- Added approval reminders, renewal with a fresh Vault session, grace periods, hard deadlines, and self-revocation retries.
- Added a paused state for failed Vault checks, with recovery within the original approval window.
- Added a workspace panel for approval status and host settings for the Vault and proxy connection.
- Added an opt-in Linux Bubblewrap launch wrap that masks the session journal.
- Added crash recovery for prepared journal writes, local service scope checks, and credential-safe request validation.
