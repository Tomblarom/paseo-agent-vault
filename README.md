# Agent Vault for Paseo

Give agents time-limited access to HTTPS APIs and remote MCP tools in one workspace.
Infisical Agent Vault holds the service credentials. Agents keep running when access changes.

## Setup

1. Add Agent Vault in **Settings → Plugins**, or run the command below on an
   authenticated Paseo 0.22.4 or newer daemon with agent tools enabled.
   Git installation requires npm and Node.js 22.19 or newer.

   ```bash
   clear
   paseo plugin install github:Tomblarom/paseo-agent-vault
   ```
2. In **Settings → Plugins → Agent Vault**, enter the Vault URL and proxy address.
   Use HTTPS or a trusted private network. If the app blocks the plugin, select
   **Allow on this device**.
3. Create a finite session in Vault for the services you want. Open **Agent Vault**
   in the workspace, check both destinations, then paste the token or copied command
   and approve it.

## Daily use

The default window is 5 hours, with a reminder 15 minutes before it ends. At the end,
access stays available while Paseo sees work in progress, up to 2 hours of grace or
the Vault session expiry, whichever comes first.

To renew, approve a fresh Vault session. To end access early, select **Revoke**.
A failed Vault check pauses access. A successful check can resume the same approval
before its original hard cutoff.

## What it does not protect

Approval is a daemon operation. Paseo provides no proof that a human performed it.
Clients and agents with daemon access can call plugin RPCs and change settings.
Each new approval needs a fresh Vault token. Existing approvals keep their destinations.

Processes running as the same OS user as the daemon can read or change the journal.
Optional Linux Bubblewrap can hide the journal from new child processes. It can fall
back to an unwrapped launch and does not protect against host-side operations or shared services.
Tool results can enter agent history and reach the model provider.

## Known issues

Workspace Sandbox 0.6.0 disables Paseo tools in its generated profiles. Vault-side
revocation can lag by a proxy poll. A manual revoke or hard cutoff can end a protected
request in flight. See the [security review](docs/security-review.md) for other limits.

## Planned passkey approval

Passkey approval is blocked on the required Agent Vault permissions. With a
public device-flow client, anyone can start a request and send you a genuine
provider link. When passkey approval is available, approve only from the
Agent Vault page and compare its code with the one shown by the provider.
See the [feasibility report](docs/passkey-feasibility.md).

[Design](docs/design.md) · [Verification](docs/verification.md) · [Test setup](dev/README.md)
