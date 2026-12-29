# Changelog

## 0.3.0

- Redesign the workspace panel: one status card with icon, colour, time left and granted services, a request card with a single **Approve with passkey** button, errors with **Try again**, **Revoke** marked as a dangerous action and a collapsed token input.
- A successful approval request and a status check without access are normal tool results, so chats no longer show them as failed calls. Failed requests, blocked or unreachable Vault and every refusal from the HTTP and MCP tools stay errors.
- Log unexpected server errors to the plugin log with a redacted message.
- Inset the plain text rows on the settings screen.
- New listing pictures, a demo and a shorter README.

## 0.2.3

- Fix passkey approval on Paseo 0.23.0. It ended with "The Vault action could not be completed" after the passkey was confirmed, and the new session was revoked.
- Fix the check for idle agents on Paseo 0.23.0. Access could stay open until the hard cutoff after agents had finished.

## 0.2.2

- Restore the exact dependency tree used by v0.2.0 so the managed Git installation can build.
- Include the session guard correction from v0.2.1.

## 0.2.1

The v0.2.1 plugin build cannot install. Use v0.2.2.

- Run the session scan on every healthy guard cycle before sending a success heartbeat.
- Continue revoking confirmed over-long sessions if delivery receipts are unavailable.

## 0.2.0

- Add workspace approval and renewal through OAuth device authorization with a supported passkey provider.
- Show the requested access bundle, duration and user code before approval. Keep manual session-token paste as a collapsed option.
- Reject and revoke newly submitted sessions with more time left than the configured maximum. Preserve existing lease deadlines during upgrades.
- Lock connection settings once in Paseo before starting new approvals, including token paste. Administrators can pre-provision the lock on the host.
- Add connection checks, English and German approval labels, and an optional standalone Agent Vault session guard. The guard in this release skipped session checks in its normal process. Use v0.2.2 for the guard and plugin.
- Bound repeated device starts and notifications, tie cancellation to the displayed request, and enforce a two-hour grace ceiling for new approvals.
- Verify minted session metadata against discovery and retain rejected credentials for revocation retries.

## 0.1.0

- Added workspace-scoped manual approvals for Infisical Agent Vault HTTPS APIs and Streamable HTTP MCP tools.
- Added approval reminders, renewal with a fresh Vault session, grace periods, hard deadlines, and self-revocation retries.
- Added a paused state for failed Vault checks, with recovery within the original approval window.
- Added a workspace panel for approval status and host settings for the Vault and proxy connection.
- Added an opt-in Linux Bubblewrap launch wrap that masks the session journal.
- Added crash recovery for prepared journal writes, local service scope checks, and credential-safe request validation.
