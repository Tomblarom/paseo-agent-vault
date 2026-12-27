# Passkey approval feasibility for 0.2.0

Infisical v0.167.31 has no creation-only role for Agent Vault.
Infisical's generic project-role API requires the RBAC entitlement to create
custom roles. Agent Vault itself evaluates only two permission sets: built-in
Admin and Member. It evaluates custom roles as Member even if their stored
rules are different. Phase 1 continued using the built-in Member role with
one bundle grant after the maintainer accepted that permission model.
[Project-role license check][role-license] · [Agent Vault role evaluation][role-policy] · [Upstream role tests][role-tests]

The disposable end-to-end run succeeded from an Authentik virtual passkey
through OIDC login and an Infisical-issued session to the HTTPS proxy. The
initial Authentik flow used explicit consent, which adds an action. Authentik
did not display the comparison code. A second disposable run removed the
Consent stage. Two requests in the same signed-in browser each required a
fresh virtual passkey assertion. Both returned `authorization_pending`
before the assertion. Leaving a third request's passkey page canceled its
browser ceremony and yielded no token. The passkey was the sole provider
action. The title `Approve %(app)s` showed the application name on the
passkey page. All services used pinned disposable
images and loopback listeners. The provider and Vault API used HTTP within
the fixture. The sample service request used HTTPS with Vault's verified
proxy CA. A scan of the container logs found no JWT-shaped strings, session
token-shaped strings, or exact proxy token.

## Authentik settings and observed behavior

- Register a dedicated **public** client. Enable the OAuth 2.0 Device
  Authorization Grant and request only `openid` plus a dedicated scope if
  needed to deliver an approver-group claim. Use a short-lived signed ID token
  (target 5 minutes or less), asymmetric signing such as RS256, and the
  provider's published JWKS. Require an exact discovery issuer, the dedicated
  client ID as the audience, and a stable subject or a dedicated signed
  approver-group claim. In Authentik 2026.11.1 the tested client used the device
  grant only, the `openid` scope only, a per-provider issuer, an RSA signing key
  published through JWKS, and no additional claims in the ID token. **Access
  code validity** and **Access token validity** were both `minutes=5`. The ID
  token was RS256 with a lifetime of 300 seconds, matching issuer and audience,
  and Authentik issued no refresh token. Device responses advertised a 300-second
  lifetime and a 5-second polling interval.
  [RFC 8628][device-rfc] · [Authentik signing and scopes][authentik-oauth]
- In Authentik, create a flow with designation **Stage Configuration** and
  authentication **Require authentication**, then select it under **System →
  Brands → Default code flow** for the active brand. Assign an application
  access policy for the permitted approvers. The fixture enrolled a discoverable
  passkey with user verification required. The application's **Authorization
  flow** required an authenticated browser and used an **Authenticator
  Validation** stage with only WebAuthn, user verification required, **Last
  authentication threshold** set to `seconds=0`, and **Not configured action**
  set to deny. A **Consent** stage set to **Always require** followed.
  In a Chromium mobile viewport (390 × 844), two requests in the same signed-in
  browser returned `authorization_pending` before passkey confirmation and
  completed only after a fresh virtual WebAuthn assertion and the Consent
  **Continue** tap. That is two provider actions per request. Including the
  proposed notification tap and Agent Vault Approve tap would make four.
  The fixture did not exercise a native phone notification or OS passkey prompt.
  [Authentik device flow][authentik-device] · [Authentik WebAuthn setup][authentik-passkey]
- Authentik's `verification_uri_complete` contained the issued user code.
  Opening it skipped the code-entry page. The code was absent from the WebAuthn,
  Consent, and success screens in both runs. The built-in Consent header names
  the application and the success challenge carries no user-code field. No
  supported setting to display this code was found for this flow.
  [Authentik device entry implementation][authentik-entry] · [Authentik finish implementation][authentik-finish] · [RFC 8628 §3.3.1][device-code]

## Infisical settings and permission limits

- Create a dedicated machine identity with organization role **No Access** and
  **OIDC Auth** as its only authentication method. In v0.167.31, set **OIDC
  Discovery URL** to the discovery base, without a trailing slash or
  `/.well-known/openid-configuration`. Infisical appends that path. Set
  **Issuer** to the exact discovery document's `issuer`, including its
  trailing slash if present. Set **Audiences** to the public client ID and
  **Subject** to the expected approver's stable `sub`. The test used that
  exact subject and empty additional Claims. Group binding was not tested.
  Infisical needs network access to discovery and JWKS. The disposable setup
  used its internal-IP opt-in on a loopback-only fixture with a separate
  provider address. That opt-in is instance-wide.
- Set **Access Token TTL** and **Access Token Max TTL** to 300 seconds and
  **Access Token Max Number of Uses** to 1. The bound JWT was exchanged at
  `POST /api/v1/auth/oidc-auth/login` on unlicensed self-hosted v0.167.31.
  One bearer-authenticated request minted a 7-hour session. Reusing the
  identity token got HTTP 401. `POST /api/v1/auth/token/revoke` with
  `accessToken` in the body returned HTTP 200 after that use. The same
  endpoint also revoked an unused token, whose next API request got HTTP
  401. Multiple OIDC logins with the same still-valid ID token each issued
  a separate one-use identity token. The use limit applies per Infisical
  token. Infisical can audit decoded OIDC claims. The fixture requested
  only `openid` and omitted optional profile claims. Cloud was not tested.
  [OIDC auth guide][infisical-oidc] · [Discovery URL handling][infisical-discovery] · [OIDC Auth routes][oidc-router] · [Identity token revocation route][token-router]
- Session minting checks `Create` on Agent Vault Sessions and checks resource
  reach separately. The minimum effective role is **Member** in the Agent
  Vault project. Grant only the intended access bundle directly to the
  identity, with no other resource grants, memberships granting more reach,
  or delegation. Vault rejects ungranted bundle names for that identity.
  A Member can also name services it can reach through the granted bundle,
  create with inline skills, read/edit/revoke its own sessions, and read
  scoped project resources. A grant therefore restricts bundle reach, but
  cannot require the caller to use the bundle field or reduce Member to the
  single creation action. [Session creation][session-service] · [Member role rules][roles]
- The session API accepts finite TTLs from 1 minute to 100 years, plus
  `never`. The project settings route and mint path expose no project- or
  role-level maximum for a minted session. The identity token's TTL and
  use limit govern API authentication, not the lifetime of a session it
  creates. A plugin request can set a fixed TTL, such as 7 hours for a 5-hour
  window and 2-hour grace, but another caller with mint permission can request
  a different TTL. [Session API validation][session-router] · [Mint service][session-service] · [Agent Vault settings][vault-settings]

### Agent Vault checks on the unlicensed fixture

| Check | Observed result |
| --- | --- |
| Bundle grant | Minting with the granted bundle returned HTTP 200. Minting with a second, ungranted bundle containing the same service returned HTTP 400. |
| Finite session and proxy | The Member minted a 7-hour session with one use of its identity token. Session-token discovery returned the service and a finite expiry. Its timestamp was 17 ms earlier than the mint response in the final run. The proxy certificate fingerprint matched Vault's fingerprint list, and a verified HTTPS call through the pinned CLI proxy 0.46.4 reached the sample service. |
| Unlimited session | The Member minted a session with `ttl: "never"`. Vault returned `expiresAt: null`. |
| Member reads | `scope=mine` returned the Member's sessions without the session token or sample upstream credential. `scope=all` returned HTTP 403. The granted service's metadata was readable without its raw credential value. |
| Variables | Listing global variables as Member returned HTTP 403. A value lookup with a nonexistent ID returned HTTP 404. Creating a global variable as Admin in the fresh project returned HTTP 400, so the value of an existing legacy variable was not tested. The release's global value route checks `ReadValue`, which the Member role lacks. [Variable service][variable-service] · [Member role rules][roles] |
| Admin listing and revocation | An Admin user listed both Member sessions by ID, creator, label, bundle, creation time, and finite or null expiry. The list omitted session tokens. Revoking each session by ID returned HTTP 200 with a revocation timestamp. |

## Proposed plugin settings

An administrator would configure the HTTPS issuer URL, public client ID,
HTTPS Vault URL, Agent Vault project UUID, machine identity UUID, default
bundle name, allowed bundle names, proxy address and optional proxy CA pin.
The existing approval window, grace and reminder settings supply the fixed
duration. A connection check can validate pinned discovery and endpoint
reachability before human approval. Testing JWT bindings and effective
session permissions requires the real flow. See [design](design.md) for the
configuration trust boundary and approval behavior. Paseo 0.22.4's
declarative notification targets are agent, workspace and plugin screen.
There is no declarative web URL target. A client tap handler can route to
the approval UI so that code comparison starts in Agent Vault.
[Paseo notification routing][notifications]

## Detecting unexpected sessions

`GET /api/v1/agent-vault/sessions` takes the project ID and paginates with
`limit` and `offset`. The response has `sessions` and `totalCount`.
Each entry includes `id`, nullable `label`, creator `actor` (user or machine
identity, with ID and name), `createdAt`, nullable `expiresAt`, and the
nullable singular `accessBundle` with ID and name. It also exposes
`source`, `status`, `revokedAt`, `metadata`, and visible services and skills.
The default `scope=mine` requires `Read` on Agent Vault Sessions.
`scope=all` additionally requires `ReadAny`. The service checks reading
separately from `Create`, but the built-in roles bundle these capabilities.
Admin is the only effective role with project-wide read and it can also
mint sessions. Member both creates and reads its own. There is no
native read-only session-list role in this version.
[List API][session-list] · [Permission checks][session-service] · [Role rules][roles]

| Option | Detection and limits |
| --- | --- |
| Check during approval | A fresh short-lived Member token could list sessions for the dedicated identity while processing an approval. Compare Vault IDs with the journal and count the extra API call in the identity token's use limit. There is no coverage between approvals or for other creators. This also violates the proposed creation-only permission. |
| External read-only monitor | With a genuinely read-only API capability, an off-host monitor could poll the dedicated project's sessions and alert on IDs missing from an authenticated feed of plugin-created IDs. Handle pagination, outages, and the race between minting and publishing an ID. Vault supplies the ID and creator, but neither proves that a specific plugin instance minted the session. Labels, metadata and source alone are insufficient. Infisical v0.167.31 lacks the required read-only role, so handing the monitor an Admin token would also hand it mint permissions. |
| Provider and Vault events | An IdP event can report authorization of the dedicated client. It cannot confirm session creation or identify the session ID. Infisical emits a session-mint audit event with session ID, actor context, bundle and expiry, which can be correlated with the plugin's IDs outside the agent machine. Self-hosted Infisical documents a license requirement for audit logs, and streaming depends on plan. Event delivery and phone alerts were not tested. [Mint audit event][session-router] · [Audit log access][audit-logs] |

An off-host watchdog with a dedicated Agent Vault project Admin identity can
enforce a policy after minting without relying on a plugin feed. Page through
`scope=all`, match the watched machine identity by `actor.type` and `actor.id`,
and compare `expiresAt - createdAt` with the maximum. A null expiry is
unlimited. Revoke active violations by ID through
`POST /api/v1/agent-vault/sessions/{sessionId}/revoke`. To notify for every
observed new session, include closed sessions in scans and keep a durable
record keyed by session ID. Offset pagination can shift as new sessions
arrive or statuses change. Repeated overlapping scans reduce misses. A
crash after webhook delivery but before recording acknowledgment can cause
a duplicate. Exactly-once delivery would require the receiver to deduplicate
by session ID. Even with successful polling, a session can be used before
detection and during the proxy's revocation propagation delay. This option
holds a standing Admin capability on the watchdog host. Agent Vault grants
that identity permission to mint sessions as well as read and revoke them.
The first feasibility run did not build a monitor. The optional [session guard](../companion/session-guard/README.md) implements this approach. [List API][session-list] · [Revoke API][session-revoke] · [Proxy revocation timing][revoke-timing]

Any correlation with plugin-created IDs depends on the integrity of the
plugin's ID feed. A caller that controls both the daemon and outbound
reporting can defeat a monitor that trusts that feed without another
attestation.

[role-license]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/domains/platform/project-management/ce/services/project-roles/service.ts
[role-policy]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/domains/agent-vault/agent-vault/ee/models/agent-vault-project-roles.ts
[role-tests]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/domains/agent-vault/agent-vault/ee/models/agent-vault-project-roles.test.ts
[roles]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/domains/agent-vault/agent-vault/ee/models/permissions/agent-vault-roles.ts
[session-router]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/ee/routes/v1/agent-vault-routers/agent-vault-session-router.ts
[session-service]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/ee/services/agent-vault-session/agent-vault-session-service.ts
[vault-settings]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/ee/routes/v1/agent-vault-routers/agent-vault-settings-router.ts
[session-list]: https://infisical.com/docs/api-reference/endpoints/agent-vault-sessions/list
[session-revoke]: https://infisical.com/docs/api-reference/endpoints/agent-vault-sessions/revoke
[revoke-timing]: https://infisical.com/docs/documentation/platform/agent-vault/revoke-a-session
[variable-service]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/ee/services/agent-vault-variable/agent-vault-variable-service.ts
[oidc-router]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/domains/platform/machine-identities/ce/router/oidc-auth-router.ts
[token-router]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/domains/platform/machine-identities/ce/router/identity-access-token-router.ts
[infisical-oidc]: https://infisical.com/docs/documentation/platform/identities/oidc-auth/general
[infisical-discovery]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/domains/platform/machine-identities/ce/clients/oidc-discovery/client.ts
[audit-logs]: https://infisical.com/docs/documentation/platform/audit-logs
[authentik-device]: https://docs.goauthentik.io/add-secure-apps/providers/oauth2/device_code/
[authentik-entry]: https://github.com/goauthentik/authentik/blob/version/2026.11.1/authentik/providers/oauth2/views/device_init.py
[authentik-finish]: https://github.com/goauthentik/authentik/blob/version/2026.11.1/authentik/providers/oauth2/views/device_finish.py
[authentik-oauth]: https://docs.goauthentik.io/add-secure-apps/providers/oauth2/
[authentik-passkey]: https://docs.goauthentik.io/add-secure-apps/flows-stages/stages/authenticator_webauthn/
[device-rfc]: https://www.rfc-editor.org/rfc/rfc8628.html
[device-code]: https://www.rfc-editor.org/rfc/rfc8628.html#section-3.3.1
[notifications]: https://paseo.sh/docs/reference/plugins#notifications
