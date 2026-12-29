# Agent Vault for Paseo

Give agents time-limited access to protected APIs and MCP tools in one Paseo
workspace. You approve the access, Infisical keeps the service credentials,
and agents keep running when access changes.

## First-time setup

1. Open **Agent Vault** in your Infisical account and create a project. Add a
   service, put it in an access bundle, and create a proxy with **Service hosts
   only**. Run the proxy using the command in Vault. Copy its SHA-256 CA
   fingerprint from **Proxies**. [Infisical quickstart](https://infisical.com/docs/documentation/platform/agent-vault/quickstart)
2. On the Paseo host, install or update the Git plugin to v0.2.3. Git
   installation requires Paseo 0.22.4 or newer, npm and Node.js 22.19 or newer.
   Allow the plugin on your device when prompted and enable Paseo agent tools
   for the providers that will use Vault.

   Fresh install

   ```bash
   clear
   paseo plugin install git:Tomblarom/paseo-agent-vault --ref v0.2.3
   ```

   Update a v0.1.0 Git installation

   ```bash
   clear
   paseo plugin update agent-vault --ref v0.2.3
   ```

   Registry installations follow the registry's approved version.

3. In the plugin's **Connection** settings, enter your Infisical origin and
   the proxy host and port reachable from the Paseo daemon. Expand
   **Advanced settings** to enter the proxy CA fingerprint you copied from Vault. If you want passkey approval, follow the
   [provider and Vault setup](docs/passkey-setup.md) and enter the passkey values
   before locking. Save and select **Test connection**. It checks reachability
   without sending credentials. When it passes, review the saved values and
   select **Lock these settings**.
   Infisical Cloud origins are `https://app.infisical.com` (US) and
   `https://eu.infisical.com` (EU). For self-hosted Infisical use your server's
   HTTPS origin. The proxy has its own address. [Infisical API origins](https://infisical.com/docs/api-reference/overview/introduction)
4. Open your workspace and tap the **Agent Vault shield** in the header.
   On a phone you can also open the workspace menu, tap Search, search for
   **Agent Vault**, and tap **Open Agent Vault**. Approve with a passkey or
   expand **Use a session token** below the workspace status. The plugin
   runs independently of the optional session guard.

## Daily use

Open the Agent Vault approval from the workspace notification, check the
requested bundle, and tap **Approve** beside the code. Confirm the
provider's passkey prompt to grant access, or select **Revoke** in the panel
to end access early.

## Session-token fallback

For token approval, select **Open Vault** and open your project. Choose
**My Resources → Services → Create session → Your own sandbox → Create now**
and select the services you want. Choose a lifetime
no longer than the maximum shown in the panel, then copy and paste the token
or copied command into the masked field. Use **Paste from clipboard** on
supported browsers or the normal Paste command in the field.

## Approval duration

The default window is 5 hours, with up to 2 hours of grace for work already
running. The default maximum for new sessions is 7 hours. The plugin rejects
and requests revocation of pasted sessions with more time left than the
limit. Vault's session discovery API reports the expiry, so the paste check
uses the remaining time. Create tokens with an original lifetime at or below
the limit in Vault. You can renew with another approval. New approvals allow
at most two hours of configured grace.

## What this plugin does not protect against

Passkey approval relies on the provider requiring a fresh passkey for each
request. Authentik does not show the comparison code on its confirmation page.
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

Before the first lock, anyone with daemon access could lock other values.
Check the destinations, durations and passkey settings before confirming.
Administrators can [pre-provision the lock](docs/passkey-setup.md#pre-provision-the-lock)
on the Paseo host. Changing or removing an existing lock requires editing
or deleting that file on the host. A mismatch blocks new approvals.
Upgrading from v0.1.0 preserves active leases. Select **Lock these settings**
once before the next approval, including token paste. Processes under the
daemon's OS user can read or change private plugin files. Optional
Bubblewrap masks that directory for new child processes when it can start.
Daemon access that can manage plugins or run commands as the daemon user
has authority beyond the settings lock. Restrict those permissions separately. Keep this plugin optional
in Paseo. Use HTTPS or an encrypted tunnel for every credential-bearing hop.
For a pasted token, Vault exposes only the remaining lifetime, so the plugin
cannot verify the original lifetime. Tool results can appear in agent
history and reach the model provider.

Paseo 0.22.4 uses the plugin subprocess's inherited `PASEO_HOME` because
`server.dataDir` was not yet released. The paste workflow can verify a proxy
automatically through Infisical's undocumented
`/api/v1/agent-vault/session/proxy-ca-fingerprints` CLI route, checked on
v0.167.31. Providing the fingerprint from Vault uses the documented proxy
certificate and skips that route. **Open Vault** opens the documented
Infisical origin because the project web route has no documented stable URL. [Interface audit](docs/interface-audit.md)

Self-hosted Infisical v0.167.31 worked without a license in the disposable
fixture. Infisical Cloud endpoints are documented. Cloud account, plan,
and network behavior were not tested. See [Infisical pricing](https://infisical.com/pricing)
and [verification](docs/verification.md).

[Design](docs/design.md) · [Test setup](dev/README.md) · [Security review](docs/security-review.md)
