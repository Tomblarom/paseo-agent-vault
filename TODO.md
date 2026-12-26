# Roadmap

## Now: 0.2.0, approve with a passkey

Maintainer request of 2026-12-26: pasting a session token is too cumbersome and unsafe for daily use. Target: tap the notification, approve, confirm the passkey. At most three actions on a phone, no token, no copying, no lifetime choice. Pasting stays as a collapsed fallback. Publishing v0.2.0 and pointing the registry review to it are approved.

Phase 1 is blocked by the required Agent Vault permissions. See the [feasibility report](docs/passkey-feasibility.md).

- [ ] Prove on disposable instances: OAuth device grant (RFC 8628) at a real OIDC provider, Infisical machine identity with OIDC auth, finite Agent Vault session, all without a license. Report any step that needs one instead of working around it
- [ ] One approval button, code comparison, one pending request per workspace with short validity and immutable package and duration
- [ ] Agents request a package with a short reason through `agent_vault_status`
- [ ] Settings for issuer, client ID, Vault project, identity and default package, with a connection test
- [ ] German and English interface where Paseo supports it
- [ ] Failure tests (wrong user, denied, expired, started twice, restart mid-flow), real Claude and Codex agents, independent security review, release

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
- Create session from Paseo. It needs a human authorization flow that keeps session-minting credentials off the daemon.
- Generic CLI proxying and additional MCP transports. The first release handles HTTPS and Streamable HTTP through Paseo tools, without changing harness networking or requiring a second launch wrap.
