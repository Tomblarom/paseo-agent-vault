# Agent Vault

Give agents time-limited access to protected APIs and MCP tools in one
Paseo workspace. You approve the access, Infisical keeps the service
credentials, and agents keep running when access changes.

Use Paseo 0.22.4 or newer with agent tools enabled, an Infisical Agent Vault
project, and an Agent Vault proxy. Set the Vault origin and proxy address
in plugin settings and lock the saved values. Approve with a supported
OIDC device-flow provider configured for a fresh passkey or paste a finite
Vault session token in the workspace panel. Git installs require Node.js
22.19 or newer. The optional journal mask requires Linux and Bubblewrap.

The default window is five hours with up to two hours of grace for work
already running. You can renew with a new approval or revoke access from
the panel. Session lengths and approved services are checked before the
plugin gives an agent access.

The daemon sends the approval ID token to the configured Vault for identity
login. Protected requests go through the configured proxy. The daemon
stores Vault session tokens to recover deadlines and retry revocation. Same-user processes can read its files. Agent tool
results can reach the model provider. A public device flow can be abused
if someone confirms a request sent from outside the Agent Vault panel.
An optional session guard monitors sessions after issuance on a separate
trusted host.

Read the [setup guide](https://github.com/Tomblarom/paseo-agent-vault#first-time-setup).
