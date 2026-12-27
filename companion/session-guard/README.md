# Agent Vault session guard

The guard watches sessions issued by one machine identity in an Agent Vault
project. It revokes active sessions with no expiry or a lifetime above your
limit and posts an alert for each new session it observes. It works independently
of Paseo and can watch sessions from any client.

Run it on a trusted host separate from the machine where agents run. The guard
has a standing Universal Auth credential with the Agent Vault **Admin** role.
Infisical grants this role project-wide listing, revocation and creation
permissions. Use a dedicated machine identity with no organization privileges
and Admin in only the watched project. Restrict its trusted IPs when practical.
Store its client secret in a file accessible to container UID 1000. Place the
container on a network that can reach Vault and your alert endpoint.

The [documented Infisical hooks](https://infisical.com/docs/documentation/platform/agent-vault/hooks)
check protected requests. The [audit stream](https://infisical.com/docs/documentation/platform/audit-log-streams/audit-log-streams)
is a plan feature and transports events. The guard uses the public
[session list](https://infisical.com/docs/api-reference/endpoints/agent-vault-sessions/list)
and [revoke](https://infisical.com/docs/api-reference/endpoints/agent-vault-sessions/revoke)
APIs to enforce the policy without relying on audit export.

## Run with Compose

1. Create a dedicated Universal Auth identity and assign it to the Agent Vault
   project as **Admin**. Copy its client ID and store its client secret in a
   secret file. Keep the identity that approves sessions as a separate Member.
2. Copy [compose.example.yaml](compose.example.yaml) and set the variables it
   names. Use `https://app.infisical.com` (US), `https://eu.infisical.com` (EU), or
   your self-hosted Infisical origin. Use the Agent Vault project UUID and the
   UUID of the Member identity to watch. Store the webhook URL in its own file.
3. Build from the Git release and start the guard. Expect a heartbeat after
   the first successful scan. A first scan also reports older sessions that
   the guard has never recorded.

   ```bash
   clear
   docker compose -f compose.example.yaml up --build -d
   ```

| Variable | Meaning |
| --- | --- |
| `VAULT_URL` | Infisical HTTPS origin, without an API path |
| `VAULT_PROJECT_ID`, `WATCHED_IDENTITY_ID` | Project and watched machine identity UUIDs |
| `VAULT_CLIENT_ID`, `VAULT_CLIENT_SECRET` | Guard identity's Universal Auth credentials |
| `MAX_LIFETIME_SECONDS` | Maximum original lifetime. Defaults to 25,200 seconds (7 hours) |
| `POLL_SECONDS`, `HEARTBEAT_SECONDS` | Defaults to 30 and 3,600 seconds |
| `WEBHOOK_URL`, `WEBHOOK_BEARER` | JSON POST destination and optional bearer authorization |
| `WEBHOOK_TOPIC` | Optional topic for receivers such as ntfy |
| `STATE_DIRECTORY` | Mount for durable delivery receipts. Defaults to `/state` |
| `ALLOW_INSECURE_HTTP` | Explicit opt-in for trusted HTTP endpoints. Loopback HTTP is allowed for disposable testing |

Credentials, IDs, destination and webhook topic also accept a `_FILE`
suffix in place of the direct value. To override defaults in the example
Compose service, add the corresponding setting to its environment.
Use one replica with an exclusive state directory per watched identity.
Changing the watched project, identity or Vault requires a separate directory.

The JSON body has an `event` of `session` or `heartbeat`, a `text` and
`message` for standard webhook receivers, and the optional `topic`. Session
events include the session ID, creation time, expiry and whether it exceeded
the limit. Configure Home Assistant to accept that body, give Slack an
incoming webhook URL, or use the ntfy server's root URL plus
`WEBHOOK_TOPIC`. The receiver sees session metadata. The guard does not send
the Vault credential, session tokens or creator-provided labels.

A successful delivery is recorded on the volume. A crash or timeout after
the receiver accepts a request but before its receipt is saved can deliver it
again. Receivers that need exact deduplication can use `sessionId`. A deleted or otherwise invisible session can be missed. Offset pagination
can shift during new issuance or deletion. The guard checks original duration
using two Vault timestamps, so clock skew between the guard and Vault does
not extend its threshold. An unreadable receipt volume suppresses notices
and success heartbeats while known violations are still enforced. The guard checks after issuance,
and a proxy can take another poll interval to apply revocation. Keep the
receipt volume and alert on missed heartbeats at the receiver. A healthy
process may still be unable to reach Vault or deliver webhooks. Only the
administrator supplies the exact Vault and webhook URLs. Restrict container
egress to those services for network-level enforcement. Cloud URLs follow Infisical's
API documentation. The live Phase 1 API checks used self-hosted Infisical.
