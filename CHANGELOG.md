# Changelog

## 0.1.0

- Added workspace-scoped manual approvals for Infisical Agent Vault HTTPS APIs and Streamable HTTP MCP tools.
- Added approval reminders, renewal with a fresh Vault session, grace periods, hard deadlines, and self-revocation retries.
- Added a paused state for failed Vault checks, with recovery within the original approval window.
- Added a workspace panel for approval status and host settings for the Vault and proxy connection.
- Added an opt-in Linux Bubblewrap launch wrap that masks the session journal.
- Added crash recovery for prepared journal writes, local service scope checks, and credential-safe request validation.
