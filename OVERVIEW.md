# Agent Vault

**Agents get access, never the keys.** You approve with a passkey, and the access
ends by itself.

## How it works

1. An agent asks for an access bundle and says why.
2. You approve it with a passkey in the workspace panel, on desktop or phone.
3. The agent's requests go through Infisical's proxy, which adds the service
   credential.
4. Access ends after 5 hours by default. While agents are still working, or Paseo
   cannot tell, it lasts up to 2 more hours. You can renew or revoke at any time.

No agent is restarted when access changes.

## What you need

- Paseo 0.22.4 or newer with agent tools enabled.
- An Infisical Agent Vault project, an access bundle and a running proxy.
- An OIDC provider with device flow that asks for a fresh passkey, or a finite
  Vault session token pasted into the panel.
- Node.js 22.19 or newer for Git installations. The optional journal mask needs
  Linux and Bubblewrap.

Set the Vault origin and proxy address in the plugin settings, test the
connection and lock the saved values.

## What is stored and sent

- The daemon sends the approval ID token to the configured Vault for identity
  login.
- Protected requests go through the configured proxy.
- The daemon stores Vault session tokens to recover deadlines and retry
  revocation.
- Session lengths and approved services are checked before an agent gets access.

## Limits

- This is not a sandbox. Processes under the daemon's user can read the plugin's
  files.
- Agent tool results can reach the model provider.
- A public device flow can be abused if someone confirms a request sent from
  outside the Agent Vault panel.
- An optional session guard monitors sessions after issuance on a separate
  trusted host.

Read the [setup guide](https://github.com/Tomblarom/paseo-agent-vault#first-time-setup).
