# Existing Paseo integrations

The [registry snapshot](https://github.com/getpaseo/plugins/tree/789c0c45d9ba172bea279fc13380bdf595b6aa75/plugins)
has no dedicated entry for manually approved Infisical Agent Vault sessions. It **does** contain
an Agent Vault integration in AgentBox. Its listing describes Infisical credentials, and its
source and documentation identify Agent Vault and explain the session lifecycle.

The table covers the eight registry pins in that snapshot and the public source of the two
additional repositories. Only source and documentation were inspected. No comparison plugin
was installed, executed or copied.

| Plugin | Behavior inspected | Decision |
| --- | --- | --- |
| [iamcxa/session-credentials](https://github.com/iamcxa/kc-paseo-plugins/tree/464109be82a91bf80106eea87b32887cda2d6afe/session-credentials) | Uses the macOS Keychain and 1Password CLI to load selected credentials into an approved conversation's environment. | Reference for choosing access from a conversation. Use a workspace lease and server-side brokerage to avoid handing credentials to the harness. |
| [yuruiz/secrets](https://github.com/yuruiz/paseo-plugins/tree/70b4aa5f576d159d6438ed7ff5b0da4763e99dcc/secrets) | One-use grants inject text or image paths into a child process. Optional 1Password Connect integration. | Reference for explicit grant state and constrained execution. Agent Vault retains and injects the upstream credential. |
| [grigoreo-fox/blind-secrets](https://github.com/grigoreo-fox/paseo-blind-secrets/tree/44b9dd39b1a9b3c4c67ca61d8c9a185f695251d5) | Private cards read or write files. Adds configurable tool instructions at session open. | Reference for masked input and capability-aware instructions. No secret file in the workspace. |
| [assistedly-inc/secrets-manager](https://github.com/Assistedly-Inc/paseo-secrets-manager/tree/2f0ba6a732b7c6e1d1f205aff816b63d1256da29) | Bitwarden and 1Password actions bind a one-use approval to a request and destination. Also integrates OneCLI and Zapier. | Reference for showing what the user is approving and pinning the destination. Agent Vault applies service and tool policy across the approved window. |
| [tomgrin10/attach-secrets](https://github.com/tomgrin10/paseo-attach-secrets/tree/38f36636527f29afc42efe59cc34ed1e75532c5f) | Workspace-scoped temporary files, expiry and archive cleanup, plus a Claude read guard and leak detection. | Reference for workspace cleanup. Keep the session token in server state and avoid modifying provider configurations. |
| [delirious6423/approvals](https://github.com/delirious6423/paseo-approvals/tree/b8df881b49c81fb56fb021f6ffddfcc6a77eab29) | Shared exact-action review for trusted connectors with bound decisions and expiry. | Reference for actionable review and visible uncertain state. Its approval records concern individual connector requests. |
| [bendavid/workspace-sandbox](https://github.com/bendavid/paseo-workspace-sandbox/tree/6d1ca2fa51e579d91f55e4246ae3c6589dd4cde0) | Workspace-selected profiles for Bubblewrap, containers and microVMs. Adds sandboxed provider variants and wraps execution. Bubblewrap starts with scratch home, mounts and a clean environment. | Preferred existing optional sandbox to try alongside the vault plugin. A server-side transport avoids a second launch wrap or exposing the token directory inside the sandbox. Provider tool support and shared host tools need an end-to-end check with the selected profile. |
| [grexcorp/agentbox](https://github.com/grexcorp/paseo-agentbox/tree/8632595971fbaa0dd048b5edaf982813b89c2da4) | Podman-based project isolation with optional Agent Vault. A Universal Auth machine identity creates sessions and renews them while in use. | Closest functional comparison. Reference for service terminology and testing. This plugin uses manually issued workspace sessions and leaves desktop and provider processes in place. |
| [fullstackhouse/paseo-secrets](https://github.com/fullstackhouse/paseo-secrets/tree/f4dcf58) | Agent-scoped secrets in plugin memory. The agent can request a private field, and a shell command emits the value for piping. | Reference for a phone-friendly request. A vault request returns immediately, and agents never receive the session token. |
| [libnewton/paseo-sandbox](https://github.com/libnewton/paseo-sandbox/tree/40e524d) | A Bubblewrap command workspace runtime with a private checkout and home, daemon authentication, and shared host networking. | Reference for stronger workspace separation. Its runtime requirements and checkout model need separate compatibility testing before support. |

No third-party code is reused. Review the license at the imported revision and retain its required
notices before any future code reuse. AgentBox carries MITNC-1.0, which has an additional restriction
and is unsuitable for code reuse here.
