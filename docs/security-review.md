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

## v0.2.0 changes for review

- The public device client ID can be reused by anyone. Authentik does not
  show the comparison code. Approve only what you just opened from the Agent
  Vault page and never from a link in chat. An authorized person's
  confirmation of a foreign request can let the initiator obtain any
  identity-granted bundle with any lifetime Vault accepts. Limit bundle
  permissions and monitor unexpected sessions. A five-minute JWT can be
  exchanged again before expiry. The one-use Infisical limit applies to
  each resulting identity token.
- The daemon-only approval configuration pins the issuer, client, Vault,
  project, identity, proxy, bundles and durations. RPCs can request and cancel
  an approval and display its verification link and user code. The device
  code, JWT and Infisical identity token stay inside the daemon process.
  The session token goes to the existing lease journal. A token-only installation
  requires the same one-time lock before accepting a new token. The settings
  confirmation creates an owner-only file exclusively. A daemon client could
  lock other values before the first confirmation. Administrators can pre-provision
  the file on the host. After the lock, a mismatch blocks both approval paths
  and RPC cannot replace or remove the file. Same-user host processes can modify
  the pins or inspect the running plugin.
- The optional guard compares creation and expiration timestamps and acts
  after issuance. It holds a standing Agent Vault Admin credential, which
  can mint sessions as well as list and revoke them. Run it outside the
  machine where agents run. Revocation can take effect only after the
  guard and proxy check in. A webhook can deliver twice after an ambiguous
  acknowledgment. Use the session ID for receiver deduplication.
- Pasted sessions are checked against the maximum remaining lifetime reported
  by Vault. Rejection starts token self-revocation and records it for retry
  if Vault is unavailable. Upgrade keeps the deadlines of already approved
  sessions. A mint response lost after Infisical commits can leave a session
  until its requested expiry or external revocation.

The independent review above did not cover the v0.2.0 changes.
