# Announcement draft

Draft for the Paseo discussion. Publish only after v0.3.0 is tagged, because the
demo link and the install command point to that tag.

## Title

Agents get access. Never the keys.

## Body

Your agent needs your billing API for one task. So you put an API key in an
environment file. The task is done in minutes; the key stays, and every agent that
can read the file has it.

![Demo: an agent asks for access, it is approved with a passkey, the agent answers, the access expires and the next call is refused.](https://github.com/Tomblarom/paseo-agent-vault/raw/v0.3.0/docs/media/demo.gif)

<sub>Sample data and a scripted demo agent. The expiry is a time-lapse of a
20-minute window and its 30-minute grace.</sub>

**Agent Vault for Paseo** is a community plugin that puts your approval in
between. An agent asks for a named bundle of services and says why. You approve it
in the workspace panel with a passkey. Its requests then go through Infisical
Agent Vault's proxy, which adds the real credential. The access ends by itself
after 5 hours by default, or up to 2 hours later while agents still work or Paseo
cannot tell. You can revoke earlier, and no agent is restarted.

You need Paseo 0.22.4+, an Agent Vault project with a proxy, and for passkey
approval an OIDC provider with device flow.

Limits: this is not a sandbox. Processes under the daemon's user can read the
plugin's session tokens, and tool results can reach the model provider.

```bash
clear
paseo plugin install git:Tomblarom/paseo-agent-vault --ref v0.3.0
```

Which service do your agents need a key for today, and how do you hand it over?
