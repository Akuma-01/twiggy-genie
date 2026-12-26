# Deployment runbook

Run a persistent Node 24 web service and PostgreSQL 16. The web service handles HTTP, MCP and SSE on the same port. It must reach the official catalogue on first boot and itself at loopback for chat. The simulator runs in the service. A sleeping service delays transitions until it wakes.

## Local container check

From the repository root, create a private Compose environment file once. Use a new project name and port if another application is listening on 3000.

```sh
mkdir -p .local
test -e .local/compose.env || (umask 077 && printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)" > .local/compose.env)
docker compose --env-file .local/compose.env up -d --build --wait
docker compose --env-file .local/compose.env ps
curl -fsS http://localhost:3000/ready
docker compose --env-file .local/compose.env exec app npm run smoke
```

Compose binds only loopback. To change the host port, set both `PORT` and `PUBLIC_URL` in that private file. Inside Compose the app always listens on port 3000. The database has a named volume and no published port. Preserve the original password for that volume. Use `docker compose --env-file .local/compose.env down` to stop the stack without deleting data.

## Public service

1. Choose an authorized account with an always-on Docker service, HTTPS ingress, outbound HTTPS and a persistent PostgreSQL database in the same region. Create a dedicated database and an application role with schema creation and migration privileges there only. Keep backups and use the provider’s verified TLS configuration. Supply the **direct session connection** to PostgreSQL. A transaction-only pooler cannot maintain the LISTEN subscription.
2. Build from the root Dockerfile. Keep the default command. Configure `DATABASE_URL` in the host’s secret store, `NODE_ENV=production`, and `PUBLIC_URL` as the exact external HTTPS origin. Use the host-supplied `PORT`, default 3000. Configure `TRUST_PROXY_HOPS` only when the exact ingress path is trusted. Restrict direct container access. Never expose PostgreSQL publicly for the browser.
3. Route the entire domain to this service, including `/mcp`. Forward Authorization, Origin, Accept, MCP headers and the original host. Disable response buffering and transformation for `/api/chat` and `/api/events`. Allow long-lived connections, at least 90 seconds for chat and at least 60 seconds idle timeout for SSE. Use `/ready` for readiness and `/health` for liveness. Allow time on initial start for migrations and a checksum-pinned download.
4. Start one replica. The entry point applies checked SQL migrations and only imports if both catalogue tables are empty. It exits on partial counts. A restart with a populated database needs no new download. For a deliberate catalogue refresh, back up, stop writes, run `npm run data:download` then `npm run db:seed` in a one-off service with the same database. This overwrites official menu fields. Review any dataset version or checksum change first.
5. Keep `LLM_PROVIDER=local` for no external model usage. For authorized inference set `LLM_PROVIDER=groq`, `GROQ_API_KEY` and optionally `LLM_MODEL`. Configure a provider-side spending limit before exposing a paid key. The current text of discovery requests may leave the service. Never put keys in the client, image, public CI logs or repository.
6. Run the following from a different machine with dependencies installed. Use a shell variable containing your actual HTTPS origin. The smoke command creates a disposable evaluation identity, places one simulated order and cancels it. The browser and official checks create more test records. Run them only on an approved target.

```sh
curl -fsS "$BASE_URL/ready"
BASE_URL="$BASE_URL" npm run smoke
BASE_URL="$BASE_URL" npm run test:web
BASE_URL="$BASE_URL" npm run eval:official -- --out .local/public-check
```

Check the browser's cookie flags, initial streaming events, same-account order updates and reconnection. Verify that a second account cannot see the first account’s orders. Restart the service while an order is active and reopen the same conversation. Check a cold start from an external network. Review rate limits at the edge. If a release fails, route traffic to the previous compatible image and verify the schema before any rollback. Never roll back by deleting the database.

## Operations

The service logs request identifiers, timings, tool outcomes, usage and transition counts. Keep access logs free of bearer headers, cookies, bodies and URL fragments. Investigate repeated 401s using token scope and expiry, 403s using the configured origin, 429s using the proxy hop count and 503s using catalogue counts. Inspect host and database logs privately. Apply retention rules to simulated accounts, conversations, expired previews and order history before a long-lived deployment.
