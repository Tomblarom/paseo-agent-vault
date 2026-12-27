# Enable passkey approval

Keep token approval if you have no suitable identity provider. A compatible
provider publishes OIDC discovery with a device authorization endpoint, issues
a signed ID token valid for at most 5 minutes for the public client, and can
require a fresh passkey for each device authorization. The device request
uses only `openid`. Enable no refresh grant or refresh scope. The one-button
opening uses `verification_uri_complete` when the provider supplies it.
Providers that only supply `verification_uri` require code entry. A fresh
browser sign-in, separate consent page or code entry adds interactions to
the three-action path. Verify this with the exact native phone and provider
configuration you intend to use.

## Set up the provider

### Authentik

1. In **Flows and Stages**, create a **Stage Configuration** flow that
   **Requires authentication**. In **System → Brands**, set it as the active
   brand's **Default code flow**.
2. Create an **Authorization** flow requiring an authenticated user. Add an
   **Authenticator Validation** stage with **WebAuthn** as the only device
   class, **User verification** required, **Last authentication threshold**
   `seconds=0`, and **Not configured action** set to deny. Enroll a
   discoverable passkey for the approver. A separate **Consent** stage is
   optional and adds one tap when it requires confirmation. Set the
   authorization flow title to `Approve %(app)s` to show the application
   name on the passkey page. Both the title and the fresh passkey requirement
   were verified on Authentik 2026.11.1 with an existing browser session.
3. Create an OAuth2/OpenID provider and link it to an application with a
   recognizable name. Select the authorization flow above, **Public**
   client type, **Device Authorization Grant** only, the `openid` scope only,
   and an RSA **Signing Key**. Use **Per-provider issuer** and leave claims
   from additional scopes out of the ID token. Set **Access code validity**
   and **Access token validity** to `minutes=5`. Bind an application access
   policy to the people who may approve.
4. Save the exact issuer from the provider's discovery document and its
   public client ID. With Authentik's default **Based on the Hashed User ID**
   subject mode, the bound subject is the approver's `uid` in Authentik's
   documented Users API. Open the Users endpoint as an Authentik administrator
   and copy the `uid` for the exact account. For **Based on user UUID**, use
   `uuid` from the same user record. No ID token is needed for either lookup.
   Authentik does not display the verification code
   on its passkey page. Approve only what you just opened from the Agent
   Vault panel and never follow a link sent in chat.

Sources: [Device code flow](https://docs.goauthentik.io/add-secure-apps/providers/oauth2/device_code/)
· [OAuth provider](https://docs.goauthentik.io/add-secure-apps/providers/oauth2/)
· [Users API](https://docs.goauthentik.io/developer-docs/api/reference/core-users-list/)
· [Passkey enrollment](https://docs.goauthentik.io/add-secure-apps/flows-stages/stages/authenticator_webauthn/)

### Other providers

A disposable Keycloak 26.8.4 client with device authentication enabled,
client authentication disabled, **Use Refresh Tokens** off, and a 5-minute
access-token lifespan issued a compatible ID token and a complete
verification link. An unlicensed Infisical instance verified the ID token
and issued a session for the Keycloak identity's granted bundle. The tested
Keycloak browser flow used a disposable password plus separate confirmation.
It did not show the code on the
confirmation screen. Configure and verify a fresh-WebAuthn browser flow
before using it for passkey approval. [Keycloak device grant](https://www.keycloak.org/securing-apps/oidc-layers)

Microsoft Entra documents device responses with an ID token for `openid`
and a tenant-specific issuer and keys. Microsoft documents manual code entry
and longer default ID token lifetimes. An app registration and suitable
tenant policy are needed. Real Microsoft accounts and fresh passkey behavior
were not tested. The token approval path does not require an OIDC provider.
[Microsoft device grant](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code)
· [Microsoft token lifetime policies](https://learn.microsoft.com/en-us/entra/identity-platform/configurable-token-lifetimes)

## Set up Agent Vault

1. Create a dedicated machine identity with organization role **No Access**.
   In **Authentication**, remove any default auth method and add **OIDC Auth**.
   Enter the OIDC Discovery URL as the issuer base without the final slash or
   `/.well-known/openid-configuration` for Infisical v0.167.31. Enter the exact
   **Issuer**, including the trailing slash if the token uses one. Set
   **Audiences** to the client ID and **Subject** to the approver's stable
   signed `sub`. Leave additional **Claims** empty for that single-subject
   setup. Discovery and signing keys must be reachable **from Infisical**.
   Use an address Infisical can resolve and reach. For example, set **OIDC
   Discovery URL** to
   `https://identity.internal.example.com/application/o/vault-approval`
   and **Issuer** to the exact
   `https://id.example.com/application/o/vault-approval/` published by that
   discovery document. A localhost URL would point to Infisical's own host
   or container and may be rejected by its network policy.
2. Set **Access Token TTL** and **Access Token Max TTL** to 300 seconds, and
   **Access Token Max Number of Uses** to 1. Limit **Access Token Trusted IPs**
   to the daemon where appropriate.
3. In the Agent Vault project, add this identity as **Member**. Grant only the
   required access bundles through each bundle's member list. Copy the
   project's UUID, the machine identity's UUID, and the bundle names. Keep
   service paths, methods, and MCP tools as narrow as practical.

[Infisical OIDC Auth](https://infisical.com/docs/documentation/platform/identities/oidc-auth/general)
· [Live results and plan limits](passkey-feasibility.md)

## Lock the connection in Paseo

1. In the plugin's **Connection** settings, expand **Passkey settings**. Enter
   issuer, client ID, project ID, identity ID, default bundle and any other
   allowed bundles. Save the settings.
2. Select **Test connection** before locking. It checks the provider, Vault
   URL and proxy address without sending credentials. Check the addresses,
   identity, bundles and duration against your provider
   and Vault. Select **Lock these settings**. Before the first lock, anyone
   with daemon access can lock other values. Administrators can pre-provision
   the file before exposing the daemon to other clients.
3. Approve a short test workspace session to verify the identity
   and bundle grant. The panel shows the requested bundle and duration first.

## Pre-provision the lock

On the daemon host, under its `PASEO_HOME`, find the plugin directory
`plugin-data/agent-vault`. Paseo creates this directory on plugin startup.
Save `approval.json` there and make it readable only by the daemon OS user
(mode 0600 on Unix). No token or client secret belongs in it. Enter matching
values in the plugin settings. For token-only setup, omit the issuer, client,
identity, project and bundle fields. For example, a passkey setup uses:

   ```json
   {
     "issuer": "https://id.example.com/application/o/vault-approval/",
     "clientId": "vault-approval",
     "vaultUrl": "https://app.infisical.com",
     "proxyAddress": "https://proxy.example.com:17323",
     "caFingerprint": "",
     "allowPublicPlainHttp": false,
     "vaultProjectId": "37000000-0000-4000-8000-000000000001",
     "vaultIdentityId": "37000000-0000-4000-8000-000000000002",
     "defaultBundle": "read",
     "allowedBundles": ["manage"],
     "approvalMinutes": 300,
     "graceMinutes": 120,
     "endpointOrigins": []
   }
   ```

   Use the real proxy certificate fingerprint you entered in settings.
   A provider that intentionally advertises another HTTPS origin for device,
   verification, or token endpoints must have that exact origin in
   `endpointOrigins`. Keep issuer and Vault HTTPS for day-to-day use.

The host file prevents clients that can write Paseo settings from redirecting
authorization or moving the approved bundle and duration. A settings mismatch blocks new approvals. Change or remove the lock by editing
or deleting the file on the host. To add passkeys to a previously locked
token-only setup, update the host file or remove it and lock the complete
settings again. Existing leases
keep their original deadlines. Pending device requests are discarded on
plugin reload or restart. See the [security review](security-review.md).
