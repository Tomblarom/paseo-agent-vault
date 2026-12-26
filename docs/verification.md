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
