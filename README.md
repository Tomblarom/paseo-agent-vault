# Agent Vault for Paseo

![Agents get access. Never the keys. An agent asks for access in a Paseo chat, and the Agent Vault panel next to it offers Approve with passkey.](assets/hero.png)

Let the agents in a Paseo workspace use your protected APIs and MCP tools without
handing them the keys: you approve with a passkey, and the access ends by itself.

![Demo: an agent asks for access, the request is approved with a passkey, the agent answers, the access expires and the next call is refused.](docs/media/demo.gif)

<sub>Recorded with sample data and a scripted demo agent. Waiting times are cut,
and the expiry is a time-lapse of a 20-minute window and its 30-minute grace
(the defaults are 5 and 2 hours).
[Watch as MP4](docs/media/demo.mp4)</sub>

## How it works

1. **The agent asks.** It names an access bundle and a reason, and Paseo notifies you.
2. **You approve with a passkey.** In the workspace panel, on desktop or phone.
3. **The agent works.** Its requests go through Infisical's proxy, which adds the
   service credential. The agent gets the results, not the key.
4. **Access ends by itself.** After 5 hours by default. While agents are still
   working, or Paseo cannot tell, it lasts up to 2 more hours. You can revoke
   earlier.

No agent is restarted when access is approved, renewed, revoked or expires.

## What you need

- Paseo 0.22.4 or newer, with agent tools enabled for your providers.
- An [Infisical Agent Vault](https://infisical.com/docs/documentation/platform/agent-vault/overview)
  project with an access bundle and a running proxy.
- For passkey approval, an OIDC provider with device flow that asks for a fresh
  passkey every time ([setup](docs/passkey-setup.md)). Without one, you paste a
  finite session token instead.
- For a Git installation, npm and Node.js 22.19 or newer on the Paseo host.

## Installation

```bash
clear
paseo plugin install git:Tomblarom/paseo-agent-vault --ref v0.3.0
```

Update an existing Git installation:

```bash
clear
paseo plugin update agent-vault --ref v0.3.0
```

Registry installations follow the registry's approved version. Allow the plugin
on your device when prompted.

## First-time setup

1. Open **Agent Vault** in your Infisical account and create a project. Add a
   service, put it in an access bundle, and create a proxy with **Service hosts
   only**. Run the proxy using the command in Vault. Copy its SHA-256 CA
   fingerprint from **Proxies**. [Infisical quickstart](https://infisical.com/docs/documentation/platform/agent-vault/quickstart)
2. In the plugin's **Connection** settings, enter your Infisical origin and the
   proxy host and port reachable from the Paseo daemon. Expand **Advanced
   settings** to enter the CA fingerprint. For passkey approval, follow the
   [provider and Vault setup](docs/passkey-setup.md) and enter the passkey values.
   Save and select **Test connection**, which checks reachability without sending
   credentials. When it passes, review the saved values and select **Lock these
   settings**.
3. Open your workspace and tap the **Agent Vault shield** in the header. On a
   phone you can also open the workspace menu, tap Search, search for
   **Agent Vault** and tap **Open Agent Vault**.

Infisical Cloud origins are `https://app.infisical.com` (US) and
`https://eu.infisical.com` (EU). For self-hosted Infisical use your server's
HTTPS origin. The proxy has its own address. [Infisical API origins](https://infisical.com/docs/api-reference/overview/introduction)

## Daily use

Open the approval from the workspace notification, check the requested bundle and
tap **Approve with passkey**. Confirm the provider's passkey prompt to grant
access. The panel shows the time left and the granted services; **Revoke** ends
access early. The plugin runs independently of the optional session guard.

![The same request on a phone, before and after approval.](assets/phone.png)

![The active state in the dark theme with the time left, the granted services and Revoke.](assets/active-dark.png)

## Session-token fallback

Expand **Use a session token** below the workspace status. Select **Open Vault**
and open your project. Choose **My Resources → Services → Create session → Your
own sandbox → Create now** and select the services you want. Choose a lifetime no
longer than the maximum shown in the panel, then copy and paste the token or
copied command into the masked field. Use **Paste from clipboard** on supported
browsers or the normal Paste command in the field.

## Approval duration

The default window is 5 hours, with up to 2 hours of grace for work already
running. The default maximum for new sessions is 7 hours. The plugin rejects
and requests revocation of pasted sessions with more time left than the
limit. Vault's session discovery API reports the expiry, so the paste check
uses the remaining time. Create tokens with an original lifetime at or below
the limit in Vault. You can renew with another approval. New approvals allow
at most two hours of configured grace.

At the end of the window the plugin withdraws access as soon as no agent in the
workspace is running, has background work or has a protected call in flight. If
Paseo reports nothing about an agent's background work, the plugin cannot tell
and keeps access until the grace period is over. The scripted demo agent is such
a case, so plan with the window plus the grace as the longest access time.

## What this plugin does not protect against

The plugin decides when agents get access through Vault. It does not sandbox
them. Read this before you rely on it.

### Passkey approval

- It relies on the provider requiring a fresh passkey for each request.
- Authentik does not show the comparison code on its confirmation page. Approve
  only what you just opened from the Agent Vault page. Never use an approval link
  from a chat. If your provider does display the code, compare it with the large
  code above the button.
- The device client ID is public. Someone who gets an authorized person to
  confirm a separate request can obtain access to any bundle that identity is
  allowed, with any Vault-supported lifetime. Infisical does not enforce a maximum
  session lifetime for this identity. Keep its bundles narrow and monitor and
  revoke over-long sessions.
- The optional [session guard](companion/session-guard/README.md) acts after
  issuance. It holds a standing Agent Vault Admin credential and must run on a
  host separate from the machine where agents run.

### The settings lock and the Paseo host

- Before the first lock, anyone with daemon access could lock other values. Check
  the destinations, durations and passkey settings before confirming.
  Administrators can [pre-provision the lock](docs/passkey-setup.md#pre-provision-the-lock)
  on the Paseo host.
- Changing or removing an existing lock requires editing or deleting that file on
  the host. A mismatch blocks new approvals.
- Upgrading from v0.1.0 preserves active leases. Select **Lock these settings**
  once before the next approval, including token paste.
- Processes under the daemon's OS user can read or change private plugin files.
  Optional Bubblewrap (Linux only) masks that directory for new child processes
  when it can start.
- Daemon access that can manage plugins or run commands as the daemon user has
  authority beyond the settings lock. Restrict those permissions separately. Keep
  this plugin optional in Paseo.

### Tokens, transport and results

- Use HTTPS or an encrypted tunnel for every credential-bearing hop.
- For a pasted token, Vault exposes only the remaining lifetime, so the plugin
  cannot verify the original lifetime.
- Tool results can appear in agent history and reach the model provider.

## Compatibility notes

Paseo 0.22.4 uses the plugin subprocess's inherited `PASEO_HOME` because
`server.dataDir` was not yet released. The paste workflow can verify a proxy
automatically through Infisical's undocumented
`/api/v1/agent-vault/session/proxy-ca-fingerprints` CLI route, checked on
v0.167.31. Providing the fingerprint from Vault uses the documented proxy
certificate and skips that route. **Open Vault** opens the documented
Infisical origin because the project web route has no documented stable URL.
[Interface audit](docs/interface-audit.md)

Self-hosted Infisical v0.167.31 worked without a license in the disposable
fixture. Infisical Cloud endpoints are documented. Cloud account, plan,
and network behavior were not tested. See [Infisical pricing](https://infisical.com/pricing)
and [verification](docs/verification.md).

[Design](docs/design.md) · [Test setup](dev/README.md) · [Security review](docs/security-review.md) · [Changelog](CHANGELOG.md)
