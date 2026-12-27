# Roadmap

## v0.2.2: approve with a passkey

Maintainer request of 2026-12-26: pasting a session token is too cumbersome and unsafe for daily use. Target: tap the notification, approve, confirm the passkey. At most three actions on a phone, no token, no copying, no lifetime choice. Pasting stays as a collapsed fallback.

The maintainer accepted Agent Vault Member with an explicit bundle grant. See the [feasibility report](docs/passkey-feasibility.md) for the remaining approval requirements.
The [interface audit](docs/interface-audit.md) includes draft upstream proposals.

- [x] Prove OAuth device grant, Infisical OIDC Auth, a finite Agent Vault session and a proxy call on unlicensed disposable instances.
- [x] Show one approval button with the user code, with short, immutable workspace requests.
- [x] Accept a package and a short reason through `agent_vault_status`.
- [x] Add issuer, client ID, Vault project, identity and bundle settings with a connection test.
- [x] Localize panel and settings labels in German and English.
- [x] Verify wrong user, denial and expiry in controlled tests, and duplicate start and mid-flow reload on the disposable daemon.
- [x] Run the real Claude and Codex agent acceptance for access refusal, bundle requests, passkey approval, grace, revoke, and re-approval.
- [x] Record independent review findings and fixes in [Security review](docs/security-review.md).
- [x] Record the trust limits accepted for release.
- [x] Correct session-guard scanning and verify the actual process and container.
- [x] Publish [v0.2.2](https://github.com/Tomblarom/paseo-agent-vault/releases/tag/v0.2.2) and verify the managed install from the public tag.
- [x] Update the existing [Paseo registry listing](https://github.com/getpaseo/plugins/pull/7508) to v0.2.2.
- [ ] Verify a native push notification tap on a physical phone.
- [ ] Test with an Infisical Cloud account.
- [x] Audit the plugin's Paseo and Infisical interfaces against public documentation. Record the compatibility baseline and draft upstream proposals.
- [x] A fresh operator completed both self-hosted approval paths using only the README and UI. Cloud setup is documented.
- [x] Verify Keycloak as a second device-flow provider and document the public Microsoft Entra option and its untested limits.
- [x] Support Vault navigation, browser clipboard paste and native OS Paste. Reject and self-revoke over-long new sessions, and preserve existing lease deadlines during upgrades.
- [x] Add and verify an independent optional watchdog with an Agent Vault Admin identity, a generic webhook, durable session receipts, and a heartbeat.
- [x] Confirm two fresh passkey approvals in one signed-in browser without separate consent. Test pending and canceled requests and confirm issuance for two allowed bundles.

## Done: first public release

- [x] Compare existing plugins and record what is reused, referenced or deliberately different (`docs/comparison.md`)
- [x] Verify the Agent Vault session API and the Paseo hooks against current documentation and a disposable instance
- [x] Approve, show remaining time, extend and revoke per workspace
- [x] Withdraw access after the window once no agent is working, with a hard limit
- [x] Reminder before the end through Paseo notifications
- [x] Optional workspace isolation with bubblewrap
- [x] Settings, setup guide, error states, compact layout and dark theme
- [x] Automated tests and an end-to-end run on an isolated daemon
- [x] Public repository, tagged release, registry submission

## Later

- Improve compatibility with Workspace Sandbox when Paseo can expose selected
  plugin tools without enabling other host operations in its provider profiles.
- Project-wide approval. It needs an explicit sharing model for workspaces, collaborators, and background work.
- Generic CLI proxying and additional MCP transports. The first release handles HTTPS and Streamable HTTP through Paseo tools, without changing harness networking or requiring a second launch wrap.
- Optionally give each bundle its own public client and Vault identity, so approving the client for a read bundle cannot mint a manage bundle.
