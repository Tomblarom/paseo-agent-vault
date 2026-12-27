# Verification

The independent review used Paseo 0.22.4 with a fresh daemon home and loopback listener,
Infisical Agent Vault's disposable Compose fixture, and an isolated Chromium profile.
No model-provider credentials were installed or used.

## Reproduced checks

- TypeScript typecheck and automated tests cover cross-workspace refusal, default
  deadlines, pagination, unknown and running work, in-flight calls, hard cutoff,
  a concurrent revoke during approval, recovery at the original deadlines,
  failed Vault checks, and pending revocation retry.
- Journal tests cover owner-only permissions, symlink rejection and recovery of a
  complete interrupted update as revoke-only. Linux isolation tests verify that
  a wrapped command cannot read the journal through its normal path and that a
  missing mount falls back to the original command. A wrapped command's own
  nonzero exit status is preserved.
- HTTP and MCP transport tests use bounded local test dispatchers. They check
  redirect refusal, response size, MCP discovery filtering, session termination,
  and credential-safe outputs. Tests generate non-issued markers in memory.
- A live Paseo SDK check invoked the installed approval RPC with malformed,
  oversized and invalid synthetic input. Responses were fixed errors. The exact
  marker was absent from returned results, plugin logs and the isolated daemon log.
  Paseo reported the plugin running after install, reload and daemon restart. A separate
  fixture plugin failed during activation and the daemon still opened a workspace terminal.
- The disposable Vault and proxy passed the fixture smoke check for unauthenticated
  refusal, finite expiry discovery, CA verification, protected HTTP and MCP calls,
  and effective self-revocation. The installed plugin independently approved a
  fresh disposable session by RPC. Its transport functions completed both protected
  requests. A different workspace remained unapproved. Both plugin reload and daemon
  restart preserved the deadlines, and plugin revocation reached the disposable Vault.
  The real session credential and its proxy encoding were absent from the returned
  results and the reviewed Paseo, Vault, proxy and upstream logs.
- The bundled Paseo web app rendered the English approval panel in a wide viewport,
  a compact viewport, and dark mode. The captured area is the live panel with
  example endpoints and an empty paste field. App-side trust was granted for this
  plugin only in the isolated browser profile.

## Git installation and listing

A clean local Git clone with no `node_modules` was installed from its pinned revision.
Paseo's managed build installed the locked runtime dependencies and the plugin reached
`running`. It reloaded successfully and passed the malformed-input RPC check again.
The public npm audit reported zero production advisories in the locked tree. The full
developer tree reported one low and five moderate advisories in the Paseo SDK's
development dependencies and their transitive packages.

The listing declares the three English panel captures and keeps host SDK packages
in development dependencies. The overview describes setup, data destinations,
provider exposure and operational limits. The registry source would be the public Git
repository at the reviewed revision, with Workspaces as a matching category.
The publication tree and reachable Git objects were checked for private host
details, paths and credential material. All dependency tarballs resolve to the
public npm registry. The replaced screenshot objects are absent from Git storage.
Repository creation, submission and publication are pending.

## Coverage limits

The automated transport and state-machine tests use scripted responses and a
controlled clock. The live transport check called the broker's network functions
directly. Provider delivery and native mobile app builds were outside this run.
The dated real-agent rerun below is separate from the independent review.
The underlying Vault proxy's timing can vary with its poll interval. See
[design](design.md) and [security review](security-review.md) for trust boundaries.

## 2026-12-26 release-candidate run

Tested code commit `36be0b1` on a fresh isolated Paseo 0.22.4 daemon with the
disposable Infisical v0.167.31 server and 0.46.4 proxy. One Claude Haiku 4.5
agent and one Codex GPT-5.6 Luna agent stayed in the same workspace throughout.
The fixture used Claude's `bypassPermissions` and Codex's `full-access` mode
for its short commands. The holds wrote disposable start and finish markers.

- Both agents' HTTP tool calls were refused without approval and returned the
  protected fixture response after approval.
- With a one-minute soft window and one minute of grace, both work commands
  started before the soft deadline and were still running when the workspace
  entered the draining state. Both agents then successfully made protected
  calls in those turns. A future heartbeat supplied idle inventory for each
  agent. After the turns finished, access was withdrawn before the hard cutoff.
- Manual revoke took place after both work commands started and before either
  finished. Both commands finished and both protected calls were refused.
  A fresh approval restored the protected calls on the same agents without a
  daemon restart or plugin reload.
- The real web app supplied the three active-approval panel captures. Each
  shows sample services and remaining time, an empty paste field, and the
  default 5 h window and 2 h grace. The capture excludes the surrounding host
  and workspace chrome.
- Suspending the disposable Vault API paused the lease. The web panel showed
  **Access paused** and both agents received the pause refusal. After the API
  returned, both agents made protected calls on the existing approval and its
  hard deadline matched the pre-outage value. A second outage lasted through
  the hard cutoff. After service returned, both agents' protected calls were
  refused and the journal had no active or pending lease.
- Typecheck and all 16 tests passed. The test run scanned tracked files, Git
  history and isolated test output for credential bytes and text identifiers.
  That scan could not detect text rendered into screenshots.
- The desktop and dark captures were retaken from an active disposable approval.
  The pointer was moved away, focus was cleared, and the panel was captured after
  a delay. All four release PNGs were then opened and inspected in full in an
  image viewer. The three panels show sample services, loopback addresses,
  remaining time, and empty token fields. No hover cards, machine names, local
  paths, or account details were visible. The fourth PNG is the shield icon.

## Public release smoke test

Installed [v0.1.0](https://github.com/Tomblarom/paseo-agent-vault/releases/tag/v0.1.0)
(`b3b8fbd96a2caf29c6b32155939757992e2c61d5`) on a fresh isolated Paseo 0.22.4 daemon using the public Git source
with `--ref v0.1.0`. The managed build installed the locked production
dependencies and Paseo reported the plugin running.

Against a fresh disposable Infisical instance, the plugin approved a finite
session. A Codex GPT-5.6 Luna agent called the protected HTTP fixture and
received the expected response. Revocation returned the workspace to
unapproved and cleared the pending journal entry.

GitHub rendered the README and served all four PNGs byte-for-byte as reviewed.

Registry intake: [Agent Vault submission](https://github.com/getpaseo/plugins/issues/7474).

## 0.2.0 disposable acceptance

The run used Paseo 0.22.4, unlicensed Infisical v0.167.31, Infisical Proxy
CLI 0.46.4, Authentik 2026.11.1, and Keycloak 26.8.4. The Paseo daemon,
browser profile and service state were disposable. Provider and Vault
listeners used loopback. HTTPS to the protected sample service used the
verified proxy CA.

| Check | Result |
| --- | --- |
| First-time connection | Saved the addresses, issuer, IDs, two bundles and CA fingerprint through Paseo's installed plugin UI. The host pin, discovery, Vault API and proxy connection checks all passed. Configured the synthetic Vault project through its public API. The walkthrough by a fresh operator using only the public guide is pending. |
| Authentik without Consent | Two short-spaced requests in the same signed-in browser each remained pending until a distinct WebAuthn assertion. The provider completed approval with one simulated passkey confirmation and issued no refresh token. Leaving a third challenge yielded no assertion and no token. The passkey page showed the application name from `%(app)s`. It did not display the user code. |
| Phone-sized Paseo web panel | In a 390 × 844 viewport, opened approval from the live panel and confirmed the virtual passkey for both `read-fixture` and `manage-fixture`. Before approval the panel showed the requested bundle. For each request, the actual active Vault session named exactly that bundle with no separately supplied services, and the panel showed the matching discovered services. The manual fixture used **Prepare passkey approval** to reach the ready panel. A mobile push notification and the native iOS/Android prompt were not exercised. |
| Keycloak interoperability | A public client with the device grant enabled and refresh disabled used its complete verification URL, issued a 300-second ID token without a refresh token, and completed an unlicensed Infisical OIDC login and named-bundle mint. The tested Keycloak browser flow had a separate confirmation and did not display the comparison code. A Keycloak WebAuthn-only profile was not tested. |
| Duplicate and reload | A second SDK start with another allowed bundle returned the first bundle and same verification link. Reload dropped that pending request. Wrong subject, provider denial, timer expiry and canceled requests were verified with bounded local test dispatchers. |
| Paste and revoke | A 9-hour and an unlimited session were refused and shown as revoked by Vault. A 5-minute token still activated a lease and manual revocation succeeded. The SDK results did not contain the submitted token. |
| Upgrade | Installed the public v0.1.0 code on the isolated daemon, approved an 8-hour session, and reloaded the v0.2.0 code from the same directory source. The recovered lease preserved its 5-hour soft deadline, 7-hour hard cutoff and original Vault expiry. |
| Guard | A dedicated project Admin identity used public APIs on unlicensed Vault. It revoked unlimited and 9-hour sessions of a watched identity, left its 7-hour session active, and delivered three session notices plus a heartbeat to a local JSON receiver. Restart produced a new heartbeat with no repeated session notices. The standalone container built locally. The Git-tag build example awaits a published tag. |
| Outputs | Inspected the light, dark and mobile panel captures and the icon. The panel captures show sample bundles and services, with no host or path chrome or hover cards. The mobile image shows a canceled disposable verification code. Scanned the isolated container and daemon logs for JWT shapes, session token shapes, known active session credentials and proxy encodings, the proxy token, and the remaining Authentik device codes. No matches were found. |

TypeScript and 22 plugin tests passed, including upgrade recovery,
cancellation, fixed TTL, bundle scope, and denial. All four companion tests
passed. The isolated daemon for that run had neither a Claude nor a Codex
login. The dated real-agent acceptance below covers those providers.
Infisical Cloud and public-provider account tests remain unverified.
The independent v0.2.0 rerun is recorded below.

A fresh fixture also applied the checked-in Authentik blueprint and served
OIDC discovery with the device and signing-key endpoints. A token-only
regression check saved the Vault and proxy addresses and proxy CA through
the installed settings UI. The daemon refused a five-minute session without
`approval.json`. With matching owner-only pins and no OIDC fields, the
same session activated the expected bundle and was then revoked. Neither
approval RPC result contained the submitted token.


## 2026-12-27 real-agent acceptance

Tested commit `9ccb902` on Paseo 0.22.4, unlicensed Infisical v0.167.31,
Infisical Proxy CLI 0.46.4 and Authentik 2026.11.1. All services and agent
homes were disposable. Only the providers' native sign-in files were
copied into the fixture. The first Claude sign-in stopped refreshing after
the previous run paused. A fresh copy of the current sign-in file and a
new Haiku session resolved it before the acceptance sequence. No usage
limit was observed in the completed run.

- Claude Haiku 4.5 and Codex GPT-5.6 Luna each called the real Agent Vault
  HTTP tool and received a refusal before approval.
- The installed settings UI showed the saved values and created the
  owner-only lock with one confirmation. Changing the Vault address
  produced a visible mismatch. A repeat lock RPC and an attempted unlock
  RPC left the file unchanged. Restoring the original setting restored the
  locked status.
- Haiku requested the read bundle with a reason. The phone-sized web
  panel showed the bundle and identified the reason as agent-provided.
  Opening approval from the panel and confirming with the virtual passkey
  produced an active session for the displayed bundle in Vault.
- Both agents were still working when the one-minute approval window
  entered its two-minute grace period. Their commands completed and both
  protected HTTPS calls succeeded in those turns. Access withdrew after
  the turns finished.
- Codex requested the manage bundle with a reason. The panel and the issued
  Vault session showed that bundle. Revoking in the panel while both agents
  were working let both commands finish and caused both protected calls to
  be refused.
- Haiku requested a new read session. A fresh passkey confirmation restored
  protected calls for both of the same agent sessions without restart or
  plugin reload. Native mobile push and the native passkey prompt were
  outside this browser-based run.
- TypeScript, all 23 plugin tests and all four companion tests passed.


## 2026-12-27 first-time setup follow-up

A fresh tester completed token approval and Authentik passkey setup using
only the README and installed UI. The follow-up ran on a disposable Paseo
0.22.4 daemon, Infisical v0.167.31, and Authentik 2026.11.1.

- The live widget prepared a default request when opened manually. Measured
  at 390 × 844: one workspace-header click, one **Approve** click next to
  the code, and one virtual WebAuthn confirmation. The notification handler
  opens that same panel for the existing request ID. A native push tap was
  outside the browser run.
- In the Infisical UI, expanded the project sidebar and followed **My
  Resources → Services → Create session → Your own sandbox → Create now**.
  The Sessions page itself had no create action.
- A wrong Vault URL failed the credential-free check before locking and
  named the Vault URL field. The corrected URL and proxy checks passed,
  then locking succeeded. The address-format check reports format only.
- An eight-hour token pasted into the live panel reported the seven-hour
  maximum and confirmed revocation on the first attempt and on a retry.
- Vault refused both an ungranted bundle and a misspelled bundle. The
  panel named the requested bundle and pointed to **Access bundles →
  Options → Manage access**. Vault deliberately uses the same error for
  both cases. A disposable machine identity without a project membership
  received HTTP 403 with `ProjectMembershipNotFound` from the live session
  endpoint. The automated test verifies the separate plugin message.
- Retook and inspected the changed compact screenshot. Its verification
  code was consumed by the disposable approval. The image contains no
  host chrome, paths, or hover cards.

## Independent 0.2.0 review rerun

The review used a clean Git clone of `ea1d994`, Paseo 0.22.4 under a fresh
daemon home, and disposable Infisical v0.167.31, proxy CLI 0.46.4 and
Authentik 2026.11.1. No model-provider sign-in was used.

- In the clean clone, typecheck, 35 plugin tests and six guard tests passed.
  The production dependency audit reported zero advisories. The full
  development install reported one low and five moderate advisories.
  Paseo installed the pinned Git source using the manifest's managed build
  and reported the reviewed revision running. The packing check included the
  manifest, overview, icon and all three English screenshots. The optional
  guard image built locally from its pinned Node image.
- Live Infisical returned the named bundle and no additional services or
  skills. Session discovery rounded the expiration down to seconds. The
  lease tests cover that observed rounding, reject later expiration or
  different scope, and recover rejected sessions for revocation.
- The installed plugin required the lock before accepting token paste.
  A valid session activated, a nine-hour session was rejected and revoked,
  settings changes produced a visible lock mismatch, and reload preserved
  the active lease deadline. The revoke RPC subsequently revoked the
  remaining lease in Vault. A protected HTTPS broker call succeeded through
  the disposable verified proxy. A separate intentionally failing optional plugin
  did not stop the daemon or prevent terminal creation.
- The managed plugin prepared a pending device approval against disposable
  Authentik. Duplicate start preserved the original bundle, code and link.
  Cancel with a different request ID left the pending request intact. Reload
  discarded the pending flow. Scripted provider tests cover denial, expiry,
  polling backoff, refresh-token refusal, redirects and unsafe links.
- A separate Universal Auth guard identity against the real Vault API revoked
  a watched nine-hour session and left a five-minute session active. A local
  webhook received session metadata without Vault authorization and persisted
  receipts prevented duplicate notices in a second run.
- The publication scan covered the tracked tree and reachable Git history.
  All ten distinct PNGs were opened and visually inspected. They show the
  shield, sample services, example or loopback origins, and expired test
  user-facing verification codes in two compact captures. The compact
  listing capture predates showing grace alongside the request. No
  device code, credential, private path or account detail was found.
  The text scan found sample addresses and public project references.
  The disposable daemon and service logs were scanned for known test
  credentials, their proxy encodings and credential-shaped strings.
  The scan found no matches.

This rerun did not use a physical phone, a native notification tap, a fresh
WebAuthn assertion, a cloud account or a real coding-agent provider. The
previous dated runs describe their separate coverage. The strict release
conditions and open decisions are in [Security review](security-review.md).

## 2026-12-27 public release smoke and guard correction

The public v0.2.0 tag points to `6ba5ff4`. On a fresh Paseo 0.22.4 daemon,
the managed Git installation ran the pinned npm preparation command and
installed the runtime dependencies. A pasted five-minute session let a
real Codex agent call the authenticated HTTPS fixture. Vault confirmed
revocation. The panel also approved the named bundle through a virtual
passkey against disposable Authentik and the unlicensed Vault. GitHub
rendered the tagged README, and the four public image files matched the
reviewed assets.

The v0.2.0 guard container built from the public tag and emitted a heartbeat
but skipped session scans when it could open the receipt store. All six
prior guard tests exercised configuration, HTTP calls, receipt storage, or
`poll()` directly. The independent live guard check exercised the polling
function as well. Those checks verified their callees and left the normal
container startup loop uncovered.

Before tagging the correction, the new child-process test failed on the
v0.2.0 guard because a heartbeat arrived before any revoke or session
notification. It passed on the fixed source. The transport unit test now
requires a successful list response and checks which authorization reaches
each endpoint. A container built from the fixed source against disposable
Infisical v0.167.31 revoked an eight-hour session, kept a five-minute
session active, and reported each new session once across repeated scans.
With an unreadable receipt volume it still revoked an eight-hour session
and withheld alerts and the heartbeat. A separate rejected live session
list request also produced no success heartbeat.

## 2026-12-27 v0.2.2 publication and registry verification

The public [v0.2.2 release](https://github.com/Tomblarom/paseo-agent-vault/releases/tag/v0.2.2)
pins commit `35d2b7dfc64aaa304469bd343cbdbe10e5bfeb62`. Before tagging, that
exact commit passed a managed Git install on an isolated Paseo 0.22.4
daemon from a fresh local Git clone, a clean `npm ci`, typecheck, 35 plugin
tests, seven guard tests, and a guard container build. The lockfile differs
from v0.2.0 only in the two root package version fields. The production-only
npm audit reported zero advisories.

- On a separate fresh isolated daemon, the public-tag managed installation
  passed its build and reported the exact commit running. A five-minute
  pasted token activated a lease. A real Codex agent made a protected HTTPS
  tool call, and Vault confirmed revocation.
- The Authentik passkey retry recorded one virtual WebAuthn assertion, but
  the request expired without creating a v0.2.2 lease. The successful
  end-to-end passkey check against the public v0.2.0 tag is recorded above.
- The guard built from the public v0.2.2 Git context, started, and delivered
  session notices and heartbeats against the disposable Vault. Those
  notices covered existing watched sessions in the fixture. The separate
  pre-tag container test above covered fresh issuance, revocation and
  unhealthy receipt storage.
- GitHub rendered the tagged README. Its published icon and three
  screenshots matched the inspected files byte for byte.
- The registry bot opened [review PR 7508](https://github.com/getpaseo/plugins/pull/7508)
  from [submission 7507](https://github.com/getpaseo/plugins/issues/7507).
  The review merged and the bot confirmed approval. The previous registry
  PR links to the new submission.
- The v0.2.0 and v0.2.1 tags were preserved. Their GitHub release notes
  describe the respective guard and installation faults and direct users
  to v0.2.2.

Native push notification tapping on a physical phone and Infisical Cloud
account behavior remain unverified.

## 2026-12-27 follow-up: v0.2.2 passkey timeout

A fresh managed install of the public v0.2.2 tag
(`35d2b7dfc64aaa304469bd343cbdbe10e5bfeb62`) reproduced the timeout against
disposable Authentik 2026.11.1 and Infisical v0.167.31. The browser used
virtual WebAuthn with required user verification and no Consent stage.
A loopback observer recorded only poll timing, HTTP status, allowlisted
OAuth results, and browser flow stage names. It recorded whether a
successful response contained an ID token, without recording its value.

The previous smoke harness saved the virtual authenticator credential at
enrollment and restored that same snapshot in new browser instances. Its
counter did not follow successful assertions. The follow-up repeated that
restore deliberately. Chromium emitted an assertion event, but Authentik
rejected assertion counter 2 because it had already recorded counter 4
for the same credential. The browser stayed at the WebAuthn validation
stage. An assertion event showed that Chromium produced a response.
Provider acceptance was visible as a redirect after the assertion, followed
by HTTP 200 from the token endpoint. [Authentik validation source](https://github.com/goauthentik/authentik/blob/version%2F2026.11.1/authentik/stages/authenticator_validate/challenge.py)

The provider advertised 300 seconds of validity and a five-second polling
interval for each request. Keeping one virtual authenticator alive advanced
its counter and issued sessions on the unchanged public tag.

| Attempt | Token endpoint results in order | Result |
| --- | --- | --- |
| First request after plugin startup | HTTP 400 `authorization_pending` at 5.056 s, HTTP 200 with an ID token at 10.113 s | The tagged plugin activated the expected Vault bundle and then revoked it. |
| Second request in the same browser | HTTP 200 with an ID token at 5.042 s | Approved and revoked. |
| Request left untouched, then canceled | HTTP 400 `authorization_pending` at 5.051 s | Cancellation stopped polling. |
| Next request after cancellation | HTTP 200 with an ID token at 5.048 s | Approved and revoked after the workspace's ten-second start throttle allowed another request. |
| Enrollment snapshot restored in a fresh virtual authenticator | All 59 polls returned HTTP 400 `authorization_pending`. First poll at 5.046 s, last at 297.389 s. | Authentik rejected the stale WebAuthn counter. The plugin expired the request at the five-minute deadline. No Vault lease was created. |
| Next request after expiry, with the current authenticator | HTTP 200 with an ID token at 5.047 s | Approved and revoked without a plugin restart. |

Poll starts for the expired request were 5.033–5.057 seconds apart.
There were no `slow_down` responses, HTTP 429s or transport failures. The
plugin's normal deadline expired while the provider still awaited a valid
confirmation. Neither the polling schedule nor a consent step caused the
timeout. The correction is to keep the virtual authenticator alive between
approvals so it retains its incremented counter. No plugin changes were
needed.
