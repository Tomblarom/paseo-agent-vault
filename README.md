# Agent Vault for Paseo

Approve time-limited workspace access to HTTPS APIs and remote MCP tools through
[Infisical Agent Vault](https://infisical.com/docs/documentation/platform/agent-vault/overview).
Vault holds the upstream credentials. The plugin attaches stable Paseo tools and checks the
current approval on every call, so agents can keep working when access changes.

## Setup

1. Enable plugins on an authenticated Paseo 0.22.4 or newer daemon, and add Agent Vault
   from its reviewed listing or Git source. Paseo prepares dependencies for Git installations.
   Keep **Paseo agent tools** enabled (`daemon.tools.enabled`, on by default). Claude Code
   and Codex can request ordinary tool permission under the configured Paseo policy.
2. In **Settings → Plugins → Agent Vault**, enter the Vault URL and proxy address. Use HTTPS
   or a private connection. The optional SHA-256 pin adds a second check to the authenticated
   CA fingerprints returned by Vault. Public plain HTTP requires a separate opt-in and
   exposes proxy or Vault authentication to anyone observing that connection.
3. In Vault, create a finite session for the services you want. Choose a Vault expiration
   that covers the local window and grace period. Open **Agent Vault** from the workspace
   explorer or through **Open Agent Vault** in the Command Center, check the displayed destinations, paste your session token or copied command,
   and choose **Approve session**.

The default approval window is five hours with a fifteen-minute reminder. After the window
ends, access is withdrawn when the workspace is idle. The two-hour default grace allows
tracked work to finish, capped by the Vault expiry shown in the panel. You can extend a
current approval or revoke it immediately. Each approval and extension emits a Paseo
notification. Changes to settings apply to new approvals. Existing approvals keep their
Vault and proxy destinations.

Agents can use `agent_vault_status` to see service names or request approval,
`agent_vault_http` for HTTPS, and `agent_vault_mcp` to list or call remote Streamable
HTTP tools. Other MCP transports and generic shell/SDK proxying are outside the first
release. Model credentials and traffic stay with the agent's provider.

## Trust and access

Use a trusted Paseo daemon and restrict access to it. Agents and clients with daemon access
can invoke plugin RPCs and write settings. They can extend an existing approval through
that access. An operator notification records the action. Approval requires a valid Vault
session token. The plugin never holds session-minting credentials.

On the daemon, the token journal is stored in a private directory under
`PASEO_HOME/plugin-data/agent-vault`. Without filesystem isolation, processes running under
the same OS account can read the journal. Keep the Vault server and proxy administration
outside the agent's reach. Authorize only the upstream services and tools each workspace
needs. Treat host plugins, shared directories and reachable host services as part of your
trust boundary.

On Linux, optionally enable **Hide the journal with Bubblewrap**. It masks the journal in
subsequent workspace launches while preserving host networking and provider history. Existing
processes keep their launch environment. Use the option with no other launch wrapper.
Provider shell policies still govern network access. The Codex local-service test used
its **Full access** mode within Bubblewrap.
Workspace Sandbox 0.6.0 disables Paseo tools in its sandbox provider profiles, which prevents
Agent Vault tool delivery through those profiles. Processes outside the wrapper, host-side
Paseo operations, shared files and local sockets outside the masked paths remain part of the
host's trust boundary.

Manual revoke and hard cutoff stop plugin access immediately. Vault may take one proxy
poll interval to refuse an existing session. If the Vault API is unreachable, the pending
revoke retries until Vault confirms it or the session expires. Revocations cannot be retried
while the plugin is out of service. Data the agent already received is in its history.
Use Vault service response masking where upstream content can contain sensitive values.

[Design](docs/design.md) · [Verification](docs/verification.md) · [Disposable test setup](dev/README.md)
