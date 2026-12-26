# Verification

## Provider compatibility gate

Paseo 0.22.4, isolated daemon and home, with `daemon.mcp.injectIntoAgents: true`.
Only the provider sign-in material was installed in the isolated provider homes for this test.

| Provider | Model | Inactive call | Active call through the same agent |
| --- | --- | --- | --- |
| Claude Code | Haiku 4.5 | Native permission request for `mcp__paseo__vault_phase_two_probe`; permitted tool returned `fixture-closed`. | Returned `fixture-open`. |
| Codex | GPT-5.6 Luna | Native permission request for `paseo.vault_phase_two_probe`; permitted tool returned `fixture-closed`. | Returned `fixture-open`. |

A server-side flag was changed between the calls. The probe recorded one `create` open
and two tool executions per agent, with matching agent IDs. No plugin reload or provider
reopen occurred between calls. This gate establishes tool delivery independently of
the real Vault integration.

## Real Vault and isolation

- Both stock providers called the Agent Vault HTTPS tool against the disposable
  protected API and the Streamable HTTP MCP tool against the protected fixture.
  The MCP result was `fixture-ok` on both providers. Paseo required ordinary tool
  permission in default mode.
- Workspace Sandbox 0.6.0 generated `claude-sandbox` and `codex-sandbox` profiles.
  The Agent Vault panel reported tool delivery unavailable. The plugin's profile
  generator sets `paseoTools.enabled: false`; both derived profiles opened with
  agent tool injection disabled.
- With this plugin's fallback enabled, both real providers in a second workspace
  received the native Agent Vault status tool and its unapproved refusal. The
  journal was readable on the host. A wrapped Claude shell got a zero exit status
  from an unreadable-journal check followed by a loopback fixture control
  request. A wrapped Codex shell passed the journal check with its default mode,
  then its own network policy denied the loopback connection. A second Codex run
  with native `full-access` mode inside Bubblewrap completed both checks with exit
  status zero. The test exercised a loopback service as an ADB-style transport.
  ADB itself was absent on the test host. Relaunching the wrapped agents preserved
  the earlier turns in their Paseo histories.
- Bubblewrap leaves networking in the host namespace. The actual provider's
  shell policy still governs tool access. It masks the journal from direct child
  filesystem access; host-side daemon actions and shared writable files require trust.

## App and artifacts

The real Paseo web app rendered the workspace panel at 1280 × 920, 412 × 880, and
1280 × 920 with dark theme. The panel was 960 px on desktop and 412 px on the
compact viewport. The light and dark screenshots have different background colors
from the actual app theme. Screenshots were captured directly from the panel using
sample data, with an empty masked field. The fixture origin and proxy use loopback
addresses. The browser check rejected account, host and session-token text in the
panel before taking screenshots.

## Lease transitions

- The real Vault session returned its services and expiry to the plugin. The
  workspace panel showed remaining time and the authenticated proxy was usable.
- An extension reset the local five-minute window. A Paseo notification subscriber
  received **Agent Vault access extended**. In the expiry scenario, the subscriber
  received **Agent Vault access approved** and **Agent Vault approval ending soon**.
- A manual revoke immediately returned a revoking state. On the same Claude and
  Codex agents, provider work commands began before the revoke and
  completed after it. The lasting work markers bracketed the final journal write:
  Claude started about 4.6 seconds before it and finished about 27.4 seconds after;
  Codex started about 2.2 seconds before it and finished about 29.8 seconds after.
  Claude's next HTTP call was refused and Codex's status call reported the lost approval.
- A one-minute approval with zero grace reached its hard cutoff while both agents
  were running. Both completed their existing work and their next protected HTTP
  requests returned the approval-required response. The test read both native
  agent statuses as running after the cutoff.
- A separate idle workspace had a one-minute soft window and one minute of grace.
  Vault self-revocation finished about one second after the soft deadline, before
  the hard cutoff.

## Recovery

- Captured both local deadlines and Vault expiration before reload and daemon
  restart. After recovery the plugin revalidated the active session and the
  deadlines matched exactly. Changing both settings endpoints preserved the
  endpoints stored with the existing lease and did not move its deadlines.
- Revoking directly at the Vault API caused the plugin to remove workspace access.
  During a separately induced Vault API outage, the plugin withdrew access locally
  and recorded a pending revoke. Haiku and Codex both started and completed a short
  turn with Vault down. After restarting Vault the pending revoke cleared.
- Installed a disposable plugin entry that throws on startup under the Agent Vault
  installation ID. Paseo reported the failure and both real providers still started
  and completed a short turn.

## Managed installation and credential checks

- Paseo acquired a pinned revision from a clean local Git clone with no
  `node_modules`. The declared build installed locked production dependencies
  and the plugin reached `running`. The isolated managed installation rejected a
  session after its Vault TTL elapsed.
- On the managed installation, both existing agents' HTTP tool calls were refused
  before approval, returned the fixture response after approval, and were refused
  after manual revoke. The plugin stayed loaded through those changes.
- The verification scan compared actual disposable session tokens and their Basic
  authentication encodings against captured RPC results and errors, agent timelines,
  daemon and provider logs, service logs, tracked files and Git history. It also
  checked the release images for those byte sequences. The browser check
  inspected the rendered panel and empty input before capture.
- TypeScript typecheck and all four automated tests passed on Linux.

## Verification limits

The UI test used the real web app with a narrow viewport. Native iOS and Android
apps, mobile push delivery, and non-Linux hosts were outside the run. The local
tool check used a loopback service because ADB was unavailable. The comparison
sandbox was checked on its pinned 0.6.0 release. Registry submission and publication
are pending independent review.
