# paseo-agent-vault

A public Paseo plugin for everyone who runs Paseo and Infisical Agent Vault. Read [README.md](README.md) and [TODO.md](TODO.md) first.

- **Goal:** no agent has access to a protected service until a person approves it. An approval lasts for a limited time (default 5 hours) and must then be confirmed again. The real credential stays in the vault.
- **Never interrupt running agents:** approving, extending, expiring and revoking work without restarting an agent. After the window ends, access is withdrawn only once no agent in scope is still working, up to a visible hard limit.
- **General use:** no assumptions about a particular host, network, service or language. Everything site-specific is a setting with a safe default.
- **Existing tools first:** use Agent Vault, Paseo plugin APIs and bubblewrap as they are. Write own code only for the gap between them. Do not rebuild a vault, a proxy or a sandbox runtime.
- **Upstream compatibility:** Always stay upstream compatible. Build nothing local that cannot be used by everyone.
- **Honest limits:** state plainly what the plugin does not protect against. Never describe convenience isolation as a security boundary.
- **Secrets:** tokens never appear in logs, timeline items, RPC results, error messages, screenshots, tests or the repository.
- **Production is off limits:** develop and test against an isolated Paseo daemon (own home and port) and a disposable Agent Vault instance with sample data. Do not install into, reload or restart the maintainer's daemon.
- **Privacy:** no private names, host names, IP addresses or account data in the repository, its history, issues or screenshots.
- Public documentation, code and commits are in English and factual. Talk to the maintainer in German, informal ("du").
