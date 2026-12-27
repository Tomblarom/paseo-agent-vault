# Agent Vault plugin design

## Scope and trust

One human-approved lease per Paseo workspace ID, including its subagents and background agents.
An operator can paste a finite Infisical session token or complete a passkey approval through an
OpenID provider. Infisical owns the real credential, service policy and its audit trail. Passkey
approval exchanges a short-lived ID token for a one-use Infisical identity token in memory.
Require an authenticated Paseo host and trusted operators. Paseo
0.22.4's plugin RPC context exposes the daemon SDK without an independent human-presence assertion.
Clients and agents with daemon access can invoke plugin RPCs and edit settings. Approval
and renewal require a fresh finite Vault token. Authenticated operators control the configured
destinations and can revoke a workspace via RPC. Verify settings before submitting a token.
Same-user host processes, trusted plugins, and shared files remain within the host's trust boundary.

## Passkey approval

See the [feasibility findings](passkey-feasibility.md) and [administrator setup](passkey-setup.md).

- The user reviews the saved settings and explicitly locks them through the
  UI, or an administrator pre-provisions an owner-only file on the host.
  Pin the issuer, client ID, Vault origin, project and identity IDs, bundle
  names, duration limits, and proxy destination and trust policy. The lock
  RPC accepts only the reviewed settings revision. It creates the file
  exclusively. Once it exists, changing or removing it requires host access.
  A mismatch blocks new approvals. Before the first lock, a daemon client
  could lock other values. Review the saved values before confirming, and
  pre-provision the file where control of initial setup matters.
  Require HTTPS for the passkey flow outside a loopback fixture. Validate discovery's exact issuer and the destinations of every
  credential-bearing request, and reject redirects on those requests. All provider origins must use the issuer's scheme. Keep
  issuer-discovered endpoints on a pinned origin or explicitly pin additional
  trusted origins during provisioning. Require Vault and proxy pins for
  new pasted sessions even when passkey approval is disabled. This controls
  daemon RPC and settings writes. Processes running as the same OS user can
  change private files or inspect the running plugin.
- Accept only a bundle from the pinned allowlist and an optional bounded reason
  marked as agent-provided. Capture the workspace, bundle, duration and pinned
  destinations once. A second request returns the current pending state
  without replacing it. Limit new starts to one per workspace per ten seconds
  and twenty per minute per plugin process. Limit request notifications to
  one per workspace and twenty per minute. Reload resets the in-memory
  limits. Keep device codes and polling state in memory until a
  short absolute deadline. Observe the provider's polling interval and
  `slow_down`, and stop on denial, expiry, cancellation, reload or shutdown.
  Restart drops the pending flow and starts with no device credential. After
  receiving a valid session, reuse the durable lease and revoke-pending
  transitions. A crash or ambiguous network failure after Vault commits a
  mint but before the daemon receives and journals it can leave an unused
  session in Vault until its requested expiry. Avoid automatic mint retries.
- Only the daemon-side approval code handles the device code, OIDC ID token,
  Infisical identity token and issued session token. OAuth and identity
  credentials stay in memory and responses carry only sanitized status.
  The panel can show the user code and open the checked verification URL.
  The lease journal keeps the issued session token for use and self-revocation
  at the original deadlines. Approval or renewal must complete a fresh human
  flow. There is no standing credential for minting sessions.
- A passkey authenticates the human to the real provider. A public client ID
  still lets an attacker start a separate device flow and share its valid
  provider link. The user's passkey can then authorize the attacker's pending
  flow. Open requests through the Agent Vault panel from a trusted notification
  and show the selected bundle, duration and a large comparison code. Compare
  the code when the provider displays it. Authentik does not show it, so start
  only from the Agent Vault panel and never use a link from chat. A pinned
  provider, recognizable application title, approver policy, narrow bundles
  and short-lived tokens reduce exposure. An approved external device request
  can use any bundle and lifetime available to the identity.
  [RFC 8628 §5.4](https://www.rfc-editor.org/rfc/rfc8628.html#section-5.4)

An OAuth authorization-code flow with S256 PKCE, a pre-registered exact HTTPS
callback on an independently trusted approval service, and confidential client
authentication there can keep redemption bound to a trusted service. The
service would also have to bind approval to a known immutable workspace request
and check the approver. PKCE alone protects a code exchange from interception.
A public device client still lets anyone initiate a flow. This alternative
requires an additional trust boundary and deployment and is outside this phase.
[OAuth security best current practice](https://www.rfc-editor.org/rfc/rfc9700.html)

## Data path

- Register stable, capability-gated tools via `agent.open.before` even with no lease. Append short
  instructions where supported. Tools identify the workspace from the native execution context and
  check current state for every call. The daemon was tested with `daemon.tools.enabled` on, via the 0.22.4 compatibility setting
  `daemon.mcp.injectIntoAgents: true` in the fixture. Provider-disallowed or unavailable tools are visible in the panel. Tool permissions
  remain governed by Paseo policy, with its normal request prompt in default mode. No tool takes a workspace ID or can approve, renew or revoke.
  The status/request tool prepares a device request when configured and sends a deduplicated native notification. On
  refusal, tell the user briefly and continue with available work.
- For HTTP, resolve a service from Vault discovery, restrict it to a configured HTTPS origin, and
  accept a relative path, method and bounded body. Host patterns and MCP endpoints come from
  authenticated session discovery. Exact hosts need no per-service setup. No caller-supplied headers are accepted. For path-restricted services, enforce whole-segment
  prefixes and reject ambiguous paths. Reject redirects and absolute URLs supplied by the agent. Use a request-local or lease-local
  Undici `ProxyAgent`, proxy Basic auth with username `x-agent-vault`, and the verified Vault
  CA for the target TLS handshake. HTTPS and private or loopback HTTP work by default. A public
  HTTP endpoint requires the explicit plain-HTTP opt-in. The UI warns that its connection exposes
  session credentials to anyone able to observe it. Model/provider traffic,
  terminals and host tools keep their own networking.
- For MCP, use the official MCP SDK's Streamable HTTP client with the same scoped dispatcher.
  Expose service-scoped list and call tools through Paseo; the harness gets a stable tool surface
  with no provider-specific session refresh. Create transport lazily and scope each MCP session and
  connection pool to one lease generation; check the lease before every dispatch; close transports
  and abort outstanding protected requests on cutoff or reload. Reject redirects, cross-origin
  endpoints and server-initiated features requiring agent context. Vault still enforces the MCP
  service and tool allowlist. Keep first-release support to remote Streamable HTTP tools.
- Native Infisical MCP gateways use their own gateway setup and OAuth grants, independent of the
  manually pasted proxy session. A static harness MCP header or an
  `infisical agent-vault run` process cannot follow the local lease and would require launch
  changes. `curl -K` works per call but would make the bearer token readable in the workspace.
  The SDK approach needs neither a local forwarding server nor a new proxy runtime.

## Lease and recovery

| State | Behavior |
| --- | --- |
| Unapproved | Calls return an approval-required result. There is no service traffic. |
| Active | Session-token discovery validates the submitted token and returns services and `session.expiresAt`. Compare the fetched proxy CA's SHA-256 fingerprint against authenticated Vault data and an optional operator pin before proxy auth. Reject missing or non-finite expiry. Commit the workspace lease before making it available. |
| Expiring | Send a notification before the soft deadline. Its tap opens the relevant workspace panel. |
| Draining | At the soft deadline, revoke as soon as the workspace has no running/initializing agent, tracked background work, or in-flight protected call. A stale snapshot or unreadable inventory is unknown and waits to the hard deadline. The hard deadline is the earlier of Vault expiry and the soft deadline plus the configured grace period. |
| Closed locally / revoke pending | Manual revoke, archive, an idle workspace during the grace period, or the hard deadline closes local admission first. Destroy the generation's connections and retry self-revoke with bounded backoff. On success or confirmed Vault expiry/revocation, remove the token. On network failure, retain only the pending-revoke record until the provider deadline. |

Use absolute timestamps, a generation per approved token, a serialized journal transition
and a time check on the call path as well as a timer. An approval starts a new window.
Renewal requires a different, valid session token and queues the old session for revocation.
A validated candidate is persisted as revoke-pending before proxy verification. Revoking
a workspace cancels in-progress approval and closes local admission immediately. Approval
records a native notification. Each lease retains its confirmed destinations for discovery,
service traffic and pending revocation regardless of settings changes. A discovery change
to the service policy withdraws the lease. A shorter Vault expiration can shorten local
deadlines. Neither revalidation nor restart extends them.
A failed Vault check pauses the lease and closes its transport. A later successful check
can resume access before the original hard cutoff.

Use workspace-scoped agent snapshots with internal and background agents included. Paginate
the results. Missing activity data, incomplete pagination, and failed lookups are unknown.
Use the running workload count when present. Concurrent observed turn transitions and
protected calls invalidate an idle decision. The host offers no atomic idle-and-revoke
operation, and cannot report arbitrary provider-owned jobs. Access can end during protected
work at the hard limit, on manual revoke, or at Vault expiry. Lease transitions leave agents,
turns, terminals and providers running.

## Storage, failures and settings

On 0.22.4, resolve a private plugin-ID subdirectory of the effective daemon `PASEO_HOME`.
The documented `server.dataDir` and async entry are unreleased. Store an atomic, versioned
journal outside the checkout (0700 directory and 0600 files on Unix) with the absolute deadlines,
trusted Vault origin, verified service identifiers, and active or revoke-pending token. Use
`registerSettings` for non-secret host defaults and configuration. Never include pasted strings,
tokens, raw upstream errors or raw transport headers in RPC responses, settings, notifications
or logs. Show the configured endpoints next to the masked input and clear the input after
submission. The approval RPC performs its own input validation and returns fixed validation
errors. Journal recovery treats complete interrupted writes as revoke-only. Journal failures
close local access. On restart after a failed write with no complete durable stage, check Vault
and revoke the session directly if needed. Tools use bounded request/response sizes, a timeout
and truncation status. Redaction covers literal session tokens and the current token's Base64
forms. Upstreams can return arbitrary data, including differently encoded credentials. Configure
Vault response masking and keep credentials out of upstream payloads.

Register quickly, recover state asynchronously and deny only Vault tools until recovery succeeds.
Keep open hooks synchronous in their work, with no Vault calls or retries, and return the original
request if local configuration is unusable.
Reload or restart reloads the same deadlines, checks Vault before resuming, retries pending
revokes and never resurrects an elapsed hard deadline. Existing provider turns do not reload on
approval changes. Paseo can reopen a session between turns on plugin install, reload or disable.
A crashed/disabled plugin has no live transports or tools; if removed while a remote revocation is
pending, its daemon cannot retry until the plugin returns. Surface pending revocation and the
known Vault deadline to the operator. Vault can take one proxy poll interval to recognize remote
revocation, so locally cancel requests and close pooled connections independently.

Required host settings are the Vault URL and proxy address. Optional settings include a CA
fingerprint pin, explicit public HTTP opt-in, a 5-hour approval window, a 2-hour grace period and a
15-minute reminder. New grace periods are capped at two hours and never extend past Vault expiry. Show workspace status, soft/hard
cutoffs and Vault expiry, and offer masked Paste, Approve, Replace and Revoke. Display pending
revocation and degraded state without exposing payloads. Use native components, theme tokens and
compact single-column layout. Only take token material from documented literal forms, never execute
the pasted shell command or accept an origin from it.

## Isolation and release boundary

Workspace Sandbox 0.6.0 sets `paseoTools.enabled: false` on its generated provider
profiles. On Paseo 0.22.4 those profiles therefore cannot attach this plugin's agent tools.
The first release offers a Linux Bubblewrap fallback, off by default, that masks the Vault
journal directory. It keeps host networking, the workspace checkout and provider history.
The daemon probes Bubblewrap before offering the wrapper. At launch, a setup failure falls
back to the original command. A command that started inside Bubblewrap runs only once.
If an earlier hook selected a wrapper, this plugin leaves the existing wrapper in place.
This applies to subsequent agents, workspace terminals, and supported command launches.
Host network services, shared files, host-side tool actions, and same-UID operations
outside a wrapper remain accessible. Keep the plugin optional in Paseo.


Later items are project-wide leases, per-bundle identities, generic proxied CLIs and additional MCP
transports. Broader scope needs an explicit sharing model. Whole-process proxying and a second launch wrap would change provider or
workspace behavior. On release, use a root manifest with tested minimum Paseo version, English
media, `OVERVIEW.md`, and a Git ref. Submit its source and Workspaces category through the
[registry template](https://github.com/getpaseo/plugins/blob/789c0c45d9ba172bea279fc13380bdf595b6aa75/.github/ISSUE_TEMPLATE/submit-plugin.yml).
See [Paseo publishing](https://paseo.sh/docs/plugins/publishing) and the [comparison](comparison.md).

See [verification](verification.md) for the independent review checks and
[security review](security-review.md) for findings and accepted limits.
