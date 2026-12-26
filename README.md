# Agent Vault for Paseo

Give agents time-limited access to protected APIs and MCP tools in one Paseo
workspace. You approve the access, Infisical keeps the service credentials,
and agents keep running when access changes.

## First-time setup

1. Open **Agent Vault** in your Infisical account and create a project. Add a
   service, put it in an access bundle, and create a proxy with **Service hosts
   only**. Run the proxy using the command in Vault. Copy its address and its
   SHA-256 CA fingerprint from **Proxies**. [Infisical quickstart](https://infisical.com/docs/documentation/platform/agent-vault/quickstart)
2. In Paseo 0.22.4 or newer, open **Settings → Plugins**, install
   `github:Tomblarom/paseo-agent-vault`, and allow the plugin on your device
   when prompted. Git installation requires npm and Node.js 22.19 or newer.
   Enable Paseo agent tools for the providers that will use Vault.
3. In the plugin's **Connection** settings, enter your Infisical origin and
   the proxy address. Expand **Advanced settings** to enter the proxy CA
   fingerprint you copied from Vault. Save and select **Copy approval.json**.
   On the machine running the Paseo daemon, save those checked values as
   `plugin-data/agent-vault/approval.json` under the daemon's Paseo home
   (usually `~/.paseo`). The file must be readable only by the daemon user
   (mode 0600 on Unix). Select **Test connection**.
   Infisical Cloud origins are `https://app.infisical.com` (US) and
   `https://eu.infisical.com` (EU). For self-hosted Infisical use your server's
   HTTPS origin. The proxy has its own address. [Infisical API origins](https://infisical.com/docs/api-reference/overview/introduction)
4. Use **Use a session token** in your workspace's Agent Vault panel, or
   follow the [passkey setup](docs/passkey-setup.md) to enable approvals
   without handling session tokens. The plugin works with either method and
   runs independently of the optional session guard.

## Daily use

Open the Agent Vault approval from the workspace notification, check the
requested bundle, and select **Approve with a passkey**. Confirm the
provider's passkey prompt to grant access, or select **Revoke** in the panel
to end access early.

## Session-token fallback

For token approval, select **Open Vault**, open your project's **Sessions**
page, and create a finite session for the bundle you want. Choose a lifetime
no longer than the maximum shown in the panel, then copy and paste the token
or copied command into the masked field. Use **Paste from clipboard** on
supported browsers or the normal Paste command in the field.

## Approval duration

The default window is 5 hours, with up to 2 hours of grace for work already
running. The default maximum for new sessions is 7 hours. The plugin rejects
and requests revocation of pasted sessions with more time left than the
limit. Vault's session discovery API reports the expiry, so the paste check
uses the remaining time. You can renew with another approval.

## Security and deployment limits

Authentik does not show the comparison code on its confirmation page.
Approve only what you just opened from the Agent Vault page. Never use an
approval link from a chat. If your provider does display the code, compare
it with the large code next to the button.

The device client ID is public. Someone who gets an authorized person to
confirm a separate request can obtain access to any bundle that identity is
allowed, with any Vault-supported lifetime. Infisical does not enforce a
maximum session lifetime for this identity. Keep its bundles narrow and
monitor and revoke over-long sessions. The optional [session guard](companion/session-guard/README.md)
acts after issuance. It holds a standing Agent Vault Admin credential and
must run on a host separate from the machine where agents run.

New approvals use a host-managed configuration file to pin destinations,
duration and any passkey settings. Installations upgrading from v0.1.0
keep their current approvals. Provision the file before approving the next
session. Processes under the daemon's OS user can read or change private plugin files. Optional
Bubblewrap masks that directory for new child processes when it can start.
Tool results can appear in agent history and reach the model provider.

Paseo 0.22.4 uses the plugin subprocess's inherited `PASEO_HOME` because
`server.dataDir` was not yet released. The paste workflow can verify a proxy
automatically through Infisical's undocumented
`/api/v1/agent-vault/session/proxy-ca-fingerprints` CLI route, checked on
v0.167.31. Providing the fingerprint from Vault uses the documented proxy
certificate and skips that route. **Open Vault** opens the documented
Infisical origin because the project Sessions web route has no documented
stable URL. [Interface audit](docs/interface-audit.md)

Self-hosted Infisical v0.167.31 worked without a license in the disposable
fixture. Infisical Cloud endpoints are documented. Cloud account, plan,
and network behavior were not tested. See [Infisical pricing](https://infisical.com/pricing)
and [verification](docs/verification.md).

[Design](docs/design.md) · [Test setup](dev/README.md) · [Security review](docs/security-review.md)
