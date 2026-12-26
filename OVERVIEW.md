# Agent Vault

Approve a workspace's access to HTTPS APIs and remote MCP tools for a limited time.

Infisical Agent Vault keeps the service credentials and applies them through its proxy.
The plugin checks the workspace's current approval on every tool call. Agents can request
approval, and supported agents keep their running sessions when you approve, renew or
revoke access. Model traffic uses the provider's own connection.

## Setup

Use Paseo 0.22.4 or newer with an authenticated daemon with agent tools enabled, an Infisical Agent Vault
instance, and an Agent Vault proxy. Git installations require npm and Node.js 22.19 or
newer on the daemon host. Set the Vault URL and proxy address in plugin settings.
Create a finite session in Vault, then paste its token or copied command into the
workspace's Agent Vault panel and approve it.

## Access and limits

The default approval lasts five hours. A reminder arrives fifteen minutes before the window
ends. The two-hour default grace covers running work, up to the Vault session expiration.
The panel shows approval status, deadlines and pending revocation. Each approval and
renewal uses a fresh finite Vault session and emits a Paseo notification.
A failed Vault check pauses access. A successful check can resume it before the original hard cutoff.

The daemon stores session tokens locally to recover deadlines and retry revocations.
Same-user host processes can read that journal unless filesystem isolation hides it.
The optional Linux Bubblewrap setting masks the journal in subsequent workspace launches.
Shared network services and provider history remain available.
Clients and agents with daemon access can invoke plugin RPCs and change settings. Existing
leases keep their original destinations. The plugin calls the configured Vault and proxy
and returns bounded HTTPS and remote Streamable HTTP MCP results to the agent. These results
can be sent to the agent's model provider. Bubblewrap is optional and available on Linux.
