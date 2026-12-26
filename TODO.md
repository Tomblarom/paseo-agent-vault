# Roadmap

## Now: first public release

- [x] Compare existing plugins and record what is reused, referenced or deliberately different (`docs/comparison.md`)
- [x] Verify the Agent Vault session API and the Paseo hooks against current documentation and a disposable instance
- [x] Approve, show remaining time, extend and revoke per workspace
- [x] Withdraw access after the window once no agent is working, with a hard limit
- [x] Reminder before the end through Paseo notifications
- [x] Optional workspace isolation with bubblewrap
- [x] Settings, setup guide, error states, compact layout and dark theme
- [x] Automated tests and an end-to-end run on an isolated daemon
- [ ] Public repository, tagged release, registry submission

## Later

- Improve compatibility with Workspace Sandbox when Paseo can expose selected
  plugin tools without enabling other host operations in its provider profiles.
- Project-wide approval. It needs an explicit sharing model for workspaces, collaborators, and background work.
- Create session from Paseo. It needs a human authorization flow that keeps session-minting credentials off the daemon.
- Generic CLI proxying and additional MCP transports. The first release handles HTTPS and Streamable HTTP through Paseo tools, without changing harness networking or requiring a second launch wrap.
