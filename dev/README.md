# Disposable test environment

Prerequisites are Docker Engine with Compose v2, Paseo 0.22.4, Bash, curl, jq, OpenSSL and
`ss`. Run from the repository root on the test host. The fixture uses a fresh directory
outside the checkout. The Vault API and proxy bind to loopback ports 46808 and 47323, and the
Paseo daemon uses 46729. Use a host where those ports are free. The Compose project is derived
from the fixture directory and the containers share a private network namespace so the app
can reach Postgres and Redis over loopback. The upstream has no published port. The first
Vault start may take a few minutes while the database migrates.

```bash
clear
fixture_root=$(mktemp -d "$HOME/paseo-vault-fixture.XXXXXX")
export VAULT_FIXTURE_STATE="$fixture_root/vault"
export PASEO_FIXTURE_STATE="$fixture_root/paseo"
dev/vault/fixture up
dev/paseo init
dev/paseo daemon start --timeout 45 --json
dev/paseo daemon status --json
```

Check that the reported Paseo home ends in the new fixture's `paseo/daemon` directory and the
listener is `127.0.0.1:46729`. Use `dev/paseo` for every subsequent CLI operation against
this daemon. It supplies a dedicated OS home and strips inherited daemon targeting variables.
The fresh daemon enables trusted plugins for local testing. Its home starts without a model
provider login.

## Configure sample services

1. Open the disposable UI at `http://127.0.0.1:46808` and create a local operator account with
   synthetic profile data. In the organization overview, open **Agent Vault** and create a project.
2. Add the two services below. Use the literal sample credential value
   `synthetic-upstream-value` in the Bearer field for both services.
3. Create a proxy in that project with **Service hosts only** and a **10-second** poll interval.
   Copy only the proxy token from the dialog. Start the proxy using the command below and paste
   the token into the hidden prompt.
4. In the same project, create a finite session for both sample services with a 5-minute TTL.
   Copy its session token into the smoke check's hidden prompt. The check revokes that session.
   Create a new session for each repetition.

| Name | Service configuration |
| --- | --- |
| `fixture-api` | HTTP API, host `db`, allow GET on `/check`. |
| `fixture-mcp` | MCP server, HTTPS URL `https://fixture-mcp/mcp`, Streamable HTTP, allow `fixture_ping` by typing its name if tool discovery is unavailable. |

```bash
clear
dev/vault/fixture proxy
dev/vault/smoke
```

Expect a passing check for denied unauthenticated access, session expiry discovery, proxy CA
verification, a protected HTTPS request, an MCP tool call, and effective self-revocation.
The fixture uses Infisical v0.167.31 and CLI 0.46.4 with pinned image digests. Browser or
terminal secrets belong only to the fixture and should stay out of transcripts, logs and images.

```bash
clear
dev/paseo daemon stop --json
dev/vault/fixture down
```

These commands stop the fixtures and keep their state and the project-specific database volume
for another run.

To remove the disposable database volume as well, use `dev/vault/fixture purge` in
place of `down`. Remove the dedicated fixture directory after both services stop.
The wrapper's `fixture-node` command can run a local SDK check copied into the Paseo
fixture directory. It verifies the daemon and passes the verified endpoint to the
script as `FIXTURE_PASEO_URL` in an isolated environment.
