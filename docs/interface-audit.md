# Upstream interface audit

Tested compatibility baseline is Paseo 0.22.4, Infisical v0.167.31 and
Infisical CLI 0.46.4. The plugin uses HTTP(S) origins supplied by the
administrator. It does not depend on Authentik-specific endpoints or claims.

| Surface | Interface |
| --- | --- |
| OpenID provider | OpenID Connect discovery, RFC 8628 device authorization and token polling, signed ID token. The same-origin and HTTPS policy is stricter than OIDC discovery. Verification URLs and network endpoints are checked against host-pinned origins. |
| Vault machine identity | `POST /api/v1/auth/oidc-auth/login` for login and `POST /api/v1/auth/token/revoke` for disposal (published in the v0.167.31 OpenAPI schema). |
| Vault sessions | `POST /api/v1/agent-vault/sessions` creates a named-bundle session. `GET /api/v1/agent-vault/session/services` discovers scope and expiry. On v0.167.31 the observed discovery expiry is rounded down to seconds relative to the mint and admin list replies. The plugin accepts that rounding without extending the local deadline. `POST /api/v1/agent-vault/session/revoke` revokes by session token. |
| Vault proxy | HTTP proxy, verified target TLS, and documented `/_agent-vault/ca` certificate endpoint. The administrator can copy the proxy SHA-256 pin from Vault. Without a pin, the installed plugin uses the undocumented `/api/v1/agent-vault/session/proxy-ca-fingerprints` route used by the CLI. This route was verified on v0.167.31. If its response is unsupported, the plugin asks for the explicit pin. |
| Session guard | Public Universal Auth login, session listing with `scope=all`, revoke by session ID. Uses a separate project Admin identity. |
| Paseo server | Public plugin RPC, settings, notification, agent-tool and lifecycle-hook APIs. Workspace refresh and activity use the public SDK. Agent work is observed with a paginated inventory and lifecycle events. |
| Paseo client | Public workspace panel, workspace header button, notification handler, workspace navigation, translations, external URL opening and settings APIs. Declarative notification targets do not include external URLs on 0.22.4. Native clipboard paste is the OS command in a masked input. A user-initiated read button is available on browsers that provide the Clipboard API. |
| Paseo local data | `PASEO_HOME` is a documented daemon setting. Its inheritance by the plugin subprocess was verified on 0.22.4. The journal and approval file use the plugin's private directory, as before. Wait for a released `server.dataDir` before migrating. |
| Vault dashboard | The account origin is documented for Cloud and self-hosted. The project-specific My Resources UI route lacks a documented stable URL, so the button opens the account origin. |

References: [Paseo plugin API](https://paseo.sh/docs/reference/plugins)
· [Paseo configuration](https://paseo.sh/docs/reference/configuration)
· [RFC 8628](https://www.rfc-editor.org/rfc/rfc8628.html)
· [Infisical API](https://infisical.com/docs/api-reference/overview/introduction)
· [Vault service discovery](https://infisical.com/docs/documentation/platform/agent-vault/service-discovery)
· [Proxy setup and CA endpoint](https://infisical.com/docs/documentation/platform/agent-vault/guides/cursor)

## Draft upstream proposals

### Infisical Agent Vault — enforce session lifetime at issuance

Please allow an Agent Vault project administrator to set a maximum finite session
lifetime for a project or a machine identity. Validate the requested TTL in all
session mint entry points and reject unlimited sessions under that policy.
Expose the effective maximum in the Sessions UI and API errors. An external
watchdog can revoke after issuance, but a newly issued session can already be
used before a poll.

### Infisical Agent Vault — separate mint and monitoring permissions

Please support a project machine-identity role whose only operation is session
creation with the granted bundles. Exclude direct service selection, inline
services and skills, and reads or edits of other resources. Also expose a
separate monitoring permission for listing and revoking sessions without mint
or project administration. This lets a short-lived approver and a standing
watchdog use distinct, narrowly scoped privileges.

### Infisical Agent Vault — document client integration URLs

Please document the proxy CA fingerprint discovery endpoint, including its
session-token authorization and response contract, or provide a supported
equivalent. A documented project Sessions deep link would also let approval
clients open the exact page without depending on the dashboard's private route.

### Authentik — show the user code on the device confirmation page

When the browser opens `verification_uri_complete`, please display its
user code in the built-in authorization flow, before the final confirmation,
so users can compare it against the initiating client. The code is currently
consumed from the link and is absent on the WebAuthn and Consent pages in
2026.11.1. RFC 8628 §3.3.1 recommends displaying it even for a complete link.

### Paseo — external notification links and user-initiated paste

Please consider a documented HTTPS notification destination with an
explicit plugin-trust check. Existing agent/workspace/screen targets remain
useful for approvals that require checking request details before opening a
provider. A documented, foreground user-gesture clipboard read API would let
native plugin buttons support token paste while preserving OS permission and
privacy prompts.
