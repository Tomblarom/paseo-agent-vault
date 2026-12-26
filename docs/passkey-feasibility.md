# Passkey approval feasibility for 0.2.0

The required least-privilege role is unavailable in Infisical v0.167.31.
Infisical's generic project-role API requires the RBAC entitlement to create
custom roles. Agent Vault itself evaluates only two permission sets: built-in
Admin and Member. It evaluates custom roles as Member even if their stored
rules are different. A license alone therefore cannot provide the proposed
creation-only role in this version. Phase 1 stopped at this gate. A fresh
license-free Vault fixture was started, then removed. The Authentik passkey
flow, OIDC exchange, session creation, and proxy call were not exercised in
this run. The settings below are an admin setup basis for a future feasibility
test. The fixture teardown began before the API readiness check completed.
[Project-role license check][role-license] · [Agent Vault role evaluation][role-policy] · [Upstream role tests][role-tests]

## Provider settings to verify

- Register a dedicated **public** client. Enable the OAuth 2.0 Device
  Authorization Grant and request only `openid` plus a dedicated scope if
  needed to deliver an approver-group claim. Use a short-lived signed ID token
  (target 5 minutes or less), asymmetric signing such as RS256, and the
  provider's published JWKS. Require an exact discovery issuer, the dedicated
  client ID as the audience, and a stable subject or a dedicated signed
  approver-group claim. Omit `offline_access` and disable refresh for this
  client where supported. Verify that the device exchange issues no refresh
  token. Access tokens and refresh tokens are unnecessary for the Vault login.
  [RFC 8628][device-rfc] · [Authentik signing and scopes][authentik-oauth]
- In Authentik, create a flow with designation **Stage Configuration** and
  authentication **Require authentication**, then select it under **System →
  Brands → Default code flow** for the active brand. Assign an application
  access policy for the permitted approvers, enable WebAuthn with user
  verification in the authentication flow, enroll a discoverable credential,
  and require a fresh passkey confirmation for each approval, including with
  an existing browser session. Set a clear application and consent name.
  Reject extra scopes and grants where the provider allows it. The exact
  reauthentication and consent sequence still needs a mobile test.
  [Authentik device flow][authentik-device] · [Authentik WebAuthn setup][authentik-passkey]
- Authentik documents that `verification_uri_complete` prefills the user
  code. This does not establish that the same code remains visible on the
  final confirmation page. The phone test must verify that the code beside
  the Agent Vault button also appears before provider approval. No setting
  for that behavior was verified. Reject providers or flows that fail this
  check. [Authentik device flow][authentik-device] · [RFC 8628 §3.3.1][device-code]

## Infisical settings and permission limits

- Create a dedicated machine identity with OIDC Auth only. Set the OIDC
  discovery URL, exact bound issuer, bound audience equal to the client ID,
  and an exact stable bound subject for a single approver or bound claims
  with the dedicated group value. Restrict its trusted source addresses where
  practical. Set both `accessTokenTTL` and `accessTokenMaxTTL` to at most
  300 seconds. Start with `accessTokenNumUsesLimit: 1` for the one
  authenticated session-creation call. Test that limit and revocation before
  accepting it. The identity-token revocation endpoint takes the token in
  the body of `POST /api/v1/auth/token/revoke`. Discard credentials after use
  regardless of the revocation outcome. The initial OIDC exchange uses
  `POST /api/v1/auth/oidc-auth/login` with `identityId` and the signed
  `jwt`. Infisical can audit decoded OIDC claims, so keep claims minimal and
  omit unnecessary personal data. [OIDC Auth routes][oidc-router] · [Identity token revocation route][token-router]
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

No monitor was built. Any future correlation depends on the integrity of the
plugin's ID feed and on access to Vault's records. An actor who controls both
the daemon and its outbound reporting can defeat a monitor that trusts that
feed without another attestation.

[role-license]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/domains/platform/project-management/ce/services/project-roles/service.ts
[role-policy]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/domains/agent-vault/agent-vault/ee/models/agent-vault-project-roles.ts
[role-tests]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/domains/agent-vault/agent-vault/ee/models/agent-vault-project-roles.test.ts
[roles]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/domains/agent-vault/agent-vault/ee/models/permissions/agent-vault-roles.ts
[session-router]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/ee/routes/v1/agent-vault-routers/agent-vault-session-router.ts
[session-service]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/ee/services/agent-vault-session/agent-vault-session-service.ts
[vault-settings]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/ee/routes/v1/agent-vault-routers/agent-vault-settings-router.ts
[session-list]: https://infisical.com/docs/api-reference/endpoints/agent-vault-sessions/list
[oidc-router]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/domains/platform/machine-identities/ce/router/oidc-auth-router.ts
[token-router]: https://github.com/Infisical/infisical/blob/v0.167.31/backend/src/domains/platform/machine-identities/ce/router/identity-access-token-router.ts
[audit-logs]: https://infisical.com/docs/documentation/platform/audit-logs
[authentik-device]: https://docs.goauthentik.io/add-secure-apps/providers/oauth2/device_code/
[authentik-oauth]: https://docs.goauthentik.io/add-secure-apps/providers/oauth2/
[authentik-passkey]: https://docs.goauthentik.io/add-secure-apps/flows-stages/stages/authenticator_webauthn/
[device-rfc]: https://www.rfc-editor.org/rfc/rfc8628.html
[device-code]: https://www.rfc-editor.org/rfc/rfc8628.html#section-3.3.1
[notifications]: https://paseo.sh/docs/reference/plugins#notifications
