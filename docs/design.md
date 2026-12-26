# Agent Vault plugin design

## Scope and trust

One human-approved lease per Paseo workspace ID, including its subagents and background agents.
The operator creates a finite session in Infisical and pastes its token or copied command into the
workspace's Agent Vault panel. The plugin holds only that session token. Infisical owns the real
credential, service policy and its audit trail. The plugin needs no user login, machine identity, or
session-creation credential. Require an authenticated Paseo host and trusted operators. Paseo
0.22.4's plugin RPC context exposes the daemon SDK without an independent human-presence assertion.
Clients and agents with daemon access can invoke plugin RPCs and edit settings. Approval requires
a Vault token, and extension of an existing lease is therefore not a separate human-security
boundary. The action notification makes both events visible to the operator.
Same-user host processes, trusted plugins, and shared files remain within the host's trust boundary.

## Data path

- Register stable, capability-gated tools via `agent.open.before` even with no lease. Append short
  instructions where supported. Tools identify the workspace from the native execution context and
  check current state for every call. The daemon was tested with `daemon.tools.enabled` on, via the 0.22.4 compatibility setting
  `daemon.mcp.injectIntoAgents: true` in the fixture. Provider-disallowed or unavailable tools are visible in the panel. Tool permissions
  remain governed by Paseo policy, with its normal request prompt in default mode. No tool takes a workspace ID or can approve, extend or revoke.
  The status/request tool sends a deduplicated native notification and returns immediately. On
  refusal, tell the user briefly and continue with available work.
- For HTTP, resolve a service from Vault discovery, restrict it to a configured HTTPS origin, and
  accept a relative path, method and bounded body. Host patterns and MCP endpoints come from
  authenticated session discovery. Exact hosts need no per-service setup. Strip authentication and hop-by-hop headers.
  Reject redirects and absolute URLs supplied by the agent. Use a request-local or lease-local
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

Use absolute timestamps, a generation per approved token, a serialized workspace transition and
a time check on the call path as well as a timer. Extend is an operator action that proposes a new
soft deadline, recomputes the hard deadline under the same Vault expiry, and updates the reminder. Every approval and extension queues a native notification. Each lease
retains its confirmed Vault and proxy endpoints for discovery, service traffic, and pending revocation
regardless of settings changes.
Reject an extension that would shorten the window or exceed Vault expiry. Report and display any
shorter grace. Vault session PATCH can change label and metadata; it cannot extend TTL. A replacement
uses a new token and separately queues the old one for revocation. Reject reuse of an active or
pending token across workspaces. Warn at approval if Vault expiry outlasts the configured approval window. Show the
Vault expiry alongside both local cutoffs. If expiry discovery is unavailable, activation fails with a
version or connectivity message.

Use `paseo.agents.list` scoped to the workspace with background entries included. Read
`status` and `backgroundWork.runningCount ?? backgroundWork.count` from the daemon snapshots
so a future scheduled heartbeat does not count as running. Include internal agents and paginate.
Use native directory updates
and turn events as wakeups. Refresh before deciding to revoke early. Provider-owned jobs that Paseo
cannot observe are unknown. Treat a host-side activity lookup failure conservatively within the
hard limit. Access can end during protected work at the hard limit, on manual revoke, or at Vault
expiry. No transition stops an agent, turn, terminal or provider.

## Storage, failures and settings

On 0.22.4, resolve a private plugin-ID subdirectory of the effective daemon `PASEO_HOME`.
The documented `server.dataDir` and async entry are unreleased. Store an atomic, versioned
journal outside the checkout (0700 directory, 0600 files, no symlinks) with the absolute deadlines,
trusted Vault origin, verified service identifiers, and active or revoke-pending token. Use
`registerSettings` for non-secret host defaults and configuration. Never include pasted strings,
tokens, raw upstream errors or raw transport headers in RPC responses, settings, notifications
or logs. Show the configured endpoints next to the masked input and clear the input after
submission. Tools use bounded request/response sizes, a timeout and an explicit truncation marker.
On refusal they instruct the agent to report briefly and carry on. Service owners must ensure upstreams do not echo credentials in payloads.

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
15-minute reminder. Grace can run up to the Vault session expiration. Show workspace status, soft/hard
cutoffs and Vault expiry, and offer masked Paste, Approve, Extend and Revoke. Display pending
revocation and degraded state without exposing payloads. Use native components, theme tokens and
compact single-column layout. Only take token material from documented literal forms, never execute
the pasted shell command or accept an origin from it.

## Isolation and release boundary

Workspace Sandbox 0.6.0 sets `paseoTools.enabled: false` on its generated provider
profiles. On Paseo 0.22.4 those profiles therefore cannot attach this plugin's agent tools.
The first release offers a Linux Bubblewrap fallback, off by default, that hides only the Vault
journal directory and selected local runtime sockets. It keeps the ordinary provider profiles,
host filesystem views outside those paths, workspace checkout and provider history. The wrapper
keeps host networking so local tools can use their host services. The daemon checks Bubblewrap
before using it and reports unavailable if the check fails.

Paseo accepts only one distinct launch wrap per operation. Use this option with no other
launch wrapper. It applies to subsequent agent, workspace terminal, and setup/teardown
launches. Host network services, shared files, host-side tool actions, and same-UID operations
outside a wrapper are outside this isolation. Avoid promising that a host agent cannot use
another workspace's exposed local interfaces. Do not mark the vault plugin required.

Later items are project-wide leases, a session-creation UI, generic proxied CLIs and additional MCP
transports. Broader scope needs an explicit sharing model. A create button would need a trusted
external human flow. Whole-process proxying and a second launch wrap would change provider or
workspace behavior. On release, use a root manifest with tested minimum Paseo version, English
media, `OVERVIEW.md`, and a Git ref. Submit its source and Workspaces category through the
[registry template](https://github.com/getpaseo/plugins/blob/789c0c45d9ba172bea279fc13380bdf595b6aa75/.github/ISSUE_TEMPLATE/submit-plugin.yml).
See [Paseo publishing](https://paseo.sh/docs/plugins/publishing) and the [comparison](comparison.md).

## Provider compatibility gate

On the isolated stock Paseo 0.22.4 daemon, Claude Haiku 4.5 called the registered MCP tool
and Codex GPT-5.6 Luna called the registered Paseo tool. Both received the inactive result,
then called again in the same agent after the operator changed the probe's approval state.
The hook recorded one interactive open per agent. Both tools used the default mode's normal
permission request. See [verification](verification.md).

## Phase 1 verification

- The isolated Paseo 0.22.4 daemon executed marker wraps for a synthetic ACP agent, workspace
  terminal and worktree setup command. The probe registered and read host settings, and the daemon
  accepted a workspace-targeted notification. The plugin worker exposed `PASEO_HOME` and no
  `server.dataDir`. The workspace-scoped SDK observed a running turn followed by idle and returned the
  synthetic agent's tracked heartbeat. It reported the idle agent's heartbeat as one item with zero running work. A
  provider with no inventory returned unavailable from `backgroundWork.list()`.
- Infisical v0.167.31 ran without a license key. The 0.46.4 proxy accepted authenticated HTTPS
  through its CA against the protected fixture, and rejected an unauthenticated CONNECT.
  `GET /api/v1/agent-vault/session/services` reported expiry and services using only the
  session token. `GET /api/v1/agent-vault/session/proxy-ca-fingerprints` returned a matching CA
  fingerprint. The session collection rejected the same token.
- The MCP SDK completed initialization, listing and a call over the Vault proxy. After
  `POST /api/v1/agent-vault/session/revoke`, an existing tunnel refused another request with
  HTTP 403 and a new tunnel was refused within two seconds in this run. Repeating self-revoke
  returned 200. A one-minute session lost access on both paths within one second of its reported
  expiry in this run. Timing was observed in this fixture with a 10-second poll interval. See [fixture setup](../dev/README.md) and [Infisical revocation](https://infisical.com/docs/documentation/platform/agent-vault/revoke-a-session).
- Phase 2 provider and isolation results are in [verification](verification.md). The Phase 1
  comparison plugins were only inspected as source.
