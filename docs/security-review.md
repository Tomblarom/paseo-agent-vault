# Security review

## Independent review of v0.1.0

The independent review targets Paseo 0.22.4 and the plugin's Git installation. The tested
Paseo daemon and Vault instance used disposable state.

| Severity | Finding | Disposition |
| --- | --- | --- |
| High | An authenticated daemon client could renew a lease using only the settings revision. A late approval could also activate after a concurrent revoke. | Renewal requires a new Vault token. Approval verifies its settings revision and cancellation before activation. Revocation cancels the candidate and aborts the current transport immediately. |
| High | A process crash during journal replacement could leave a session token in an orphaned staging file. A validated token had no durable revocation record while the proxy check was in progress. | Persist candidates as pending before proxy verification. Recover complete staged writes conservatively, with pending entries taking precedence. A staged approval never activates by itself. A local IPC ownership guard prevents two plugin instances from brokering over the same journal. |
| Medium | Drain treated several unknown states as idle and gave up on any multi-page inventory. A call or observed turn could start after an idle read. | Read scoped pages including internal and background agents. Unknown activity waits. Recheck the activity revision and call counter in the serialized withdrawal. Enforce the absolute hard cutoff on tools and close connections independently. |
| Medium | The HTTP broker left service path restrictions entirely to the proxy. The MCP broker returned every advertised tool and left the remote session allocated after closing the client. | Enforce method and whole-segment path scopes for HTTP. Restrict MCP to the exact endpoint, filter tool discovery and attempt remote session termination on normal completion. Abort local requests and destroy pooled connections on withdrawal. |
| Medium | Proxy verification fingerprinted one certificate but could install a wider PEM bundle. HTTP output redacted literal tokens but missed the token's Base64 proxy credential. | Install only the fingerprinted certificate with TLS verification enabled. Redact the current token's literal and Base64 forms in response text. Validate pasted RPC input inside the handler and return fixed error text. Drop bodies beyond transport limits. |
| Medium | Bubblewrap could pass startup validation and later prevent a provider, terminal or command from starting when the mask could no longer be prepared. | Keep Bubblewrap off by default, preserve an existing host wrapper and check prerequisites at launch. Fall back before command execution if namespace preparation fails. A command that started inside Bubblewrap runs once. |
| Medium | A listing screenshot displayed host and workspace path details. | Replace the listing media with direct captures of the actual English Paseo panel using sample data. Remove the previous images from local Git history and discard the old reflog and objects. |
| Low | Earlier instructions described the permission, activity and verification guarantees more broadly than the code supported. | Document the observed behavior and separate the conditions required for publication from local verification. |

## Accepted limits

- Paseo's authenticated plugin RPCs and host settings are administrative capabilities.
  There is no independent human-presence assertion in the 0.22.4 API. Keep control
  over token issuance, daemon access, and host settings. Existing leases and pending revokes retain
  their original Vault and proxy destinations.
- The broker scopes tools using Paseo's execution context. It relies on the daemon to
  protect workspace identity and authorize tool dispatch. Host access under the daemon's
  OS user, other trusted plugins, host-side operations, and independent credentials
  are outside that enforcement. Bubblewrap masks one directory in new child processes.
  A fallback launch, another wrapper, existing processes, and shared services can
  expose host access.
- Vault-side revocation, discovery changes and outages are observed on periodic checks,
  subject to network latency and Vault proxy polling. A local hard cutoff or revoke also
  aborts local transport, including pooled connections. It cannot undo upstream actions,
  delete data already returned, or guarantee cleanup on a remote MCP server that cannot
  be reached or does not implement session termination.
- Early withdrawal uses a paginated snapshot plus observed events. Paseo has no atomic
  idle-and-withdraw operation. Work absent from Paseo's inventory can outlive that decision.
  Hard cutoff and manual revoke can interrupt a protected request. Agent processes and
  turns are not stopped by lease transitions.
- On a storage failure, the plugin denies local access. A revoke that could not be
  persisted may require direct revocation in Vault before recovery. Crash recovery
  can only use complete, durable records. Revocation retries run while the plugin
  is loaded and stop when the finite Vault session expires.
- The journal uses Unix ownership checks, a private directory and atomic replacement.
  It is not a defense against concurrent modification by processes with the same
  OS identity. Filesystem isolation and deletion are also subject to host backups
  and snapshots. On systems with filesystem Unix sockets, an unclean shutdown
  can leave the broker guard present. Confirm the old broker is gone before
  removing a stale socket or recovering access.
- Verified HTTPS is the preferred transport. Plain HTTP on a private network
  relies on that network's confidentiality. Public plain HTTP requires opt-in.
  Redaction addresses supported token representations. Arbitrary remote text,
  nested encodings, upstream secrets and model-provider retention require Vault
  policy, upstream response masking and trusted service configuration.

See [verification](verification.md) for what was reproduced and the
[Paseo publishing guide](https://paseo.sh/docs/plugins/publishing.md) and
[registry form](https://github.com/getpaseo/plugins/blob/main/.github/ISSUE_TEMPLATE/submit-plugin.yml)
for the publication requirements.

## Independent review of v0.2.0

Scope: branch `passkey-approval-feasibility` at `ceee4ff` and the fixes below,
against `39c1208`. The shipped Paseo version under test was 0.22.4.
Review and tests used local or disposable resources.

| Severity | Finding | Disposition |
| --- | --- | --- |
| High | Human approval depends on the provider configuration and trust boundary. The public client is usable outside Paseo. Authentik lacks a comparison code on its confirmation screen. A successful authorization outside Paseo can mint any identity-granted bundle with a Vault-supported lifetime. Vault does not bind that authorization to the approved workspace, bundle or lifetime. | Accepted by the maintainer for v0.2.0. A trusted operator, mandatory fresh WebAuthn, subject and audience binding, and narrow grants reduce exposure. A separate authority and issuance policy are needed for a stronger guarantee. The optional guard detects violations after issuance. |
| High | The first lock is writable by any client with the necessary daemon RPC and settings permissions. The plugin and same-OS-user processes share authority over files. A daemon client that can manage trusted plugins or run unrestricted host commands has authority beyond the settings lock. | Accepted deployment boundary for v0.2.0. Pre-provision approval pins before granting daemon access. Restrict command, plugin-management and file access independently of Agent Vault. The settings lock prevents redirection through ordinary settings writes once provisioned. Bubblewrap is convenience isolation. |
| High | A mint returning a token with invalid metadata or arriving after cancellation could skip durable cleanup. The minted reply did not reject extra scope and both paths accepted up to five extra seconds. | Queue rejected minted credentials for revocation, with best-effort direct revoke if storage fails. Verify named bundle, empty additional scope, expiry and project. Require discovery to agree with mint before activation, accepting only the observed downward rounding to whole seconds. Apply a strict maximum and check the request deadline at activation. A lost mint response can still leave an unused Vault session. |
| Medium | Canceled and remounted requests could generate repeated provider calls and notices. A stale cancellation could cancel a newer request. | Rate-limit provider starts per workspace and host, rate-limit notifications separately, and require the request ID for panel cancellation. Keep one current request per workspace and suppress another mint during cleanup. The panel groups the link, user code, bundle and duration from one response and hides expired or stale-notification links. An already opened provider page can remain open after local cancellation. |
| Medium | An explicitly configured second origin could downgrade HTTPS discovery to an HTTP endpoint. The verification code and both verification URLs had incomplete validation. | Enforce the issuer's scheme for pinned provider origins and reject network redirects. Check both verification URLs, reject known device code material from the visible link and user code, and pin loopback HTTP localhost connections. HTTPS origins are operator trust decisions. Pre-lock connection tests are credential-free outbound probes and require a daemon with trusted clients. |
| Medium | A lock write could race a newer settings revision and a crash between hard link and unlink could leave a valid file unreadable. | Recheck the reviewed revision during staging, publish exclusively, and accept the two links expected during interrupted publication. A race that saves different settings after publication produces a mismatch. Corrupt and unsafe lock files fail closed and remain in place. |
| Medium | The guard default allowed eight hours. Webhook latency delayed later revokes, and one bad page or unreadable receipt volume suppressed all enforcement. | Default to seven hours, validate and bound replies, enforce violations from confirmed rows before webhook delivery, and continue enforcement during receipt failures. A failed scan or delivery suppresses the success heartbeat. Use an external missed-heartbeat alert. Offset pagination can still miss a moving or deleted row. |
| Medium | Pasted-token discovery exposes only remaining lifetime. Vault can issue longer, unlimited, or externally usable sessions before the plugin sees them. | Reject and queue revocation for sessions with remaining time above the local cap or no expiry. An operator must create the token in Vault with the original duration limit. Preserve already approved v0.1.0 lease deadlines. An original lifetime guarantee for paste needs a trusted issuance timestamp or Vault enforcement. |
| Low | The approval view omitted grace and stopped showing a warning when a legacy Vault session outlasted the local cutoff. | Show the review window and grace together and restore the expiry and original destination information when relevant. |

### Credential handling and operator limits

- Vault verifies the ID token signature, issuer, audience and subject through its
  configured OIDC Auth integration. The plugin checks claims and lifetime before
  forwarding the ID token to the locked Vault. Keep the 300-second limits and
  one-use policy configured in Vault. The login reply does not expose the use
  limit. The plugin makes one mint request and attempts identity-token revocation
  on exit. A provider refresh token is refused. No OAuth access token is used.
  A short-lived ID token remains replayable until its expiry if acquired.
- The client sees the user code and verification URL. Device credentials and
  identity credentials stay in memory during the flow. A session token may
  pass through the masked paste input and is stored in the private lease journal
  for recovery and revocation. Trusted services and administrators must keep
  credentials out of arbitrary labels, free text, and responses.
- Paste and proxy deployments using plaintext HTTP expose session credentials
  to observers on that hop. For production, use HTTPS or a trusted encrypted
  tunnel to a loopback proxy. CA pinning verifies the target TLS handshake.
  Default settings retain the private-HTTP compatibility path.
- The guard's standing project Admin credential can mint and revoke independently.
  Run it outside the agent host with a dedicated identity, secret files and
  network controls. A receiving webhook sees session metadata. Receipts reduce
  repeats across restart. Crashes or ambiguous acknowledgments require receiver
  deduplication by session ID. An unseen, malformed or recently issued session
  can remain usable until a successful scan and proxy refresh.
- Lease transitions leave agents running. Crash, manual revoke, expiration and
  hard cutoff can end a protected request. Keep the Paseo plugin optional.
  Paseo can fail an individual launch if a waiting hook fails or times out.
  Marking a plugin required is a daemon-wide availability choice.

See [verification](verification.md) for the disposable checks. The upstream
proposals in the [interface audit](interface-audit.md) are drafts.
