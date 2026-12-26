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

## Render deployment example

Use an authorized workspace with an always-on service and an existing PostgreSQL database that will remain available for the full review period. Check [Render's free tier limits](https://render.com/docs/free) before provisioning. Idle free services can sleep, and a free Render database expires after 30 days. A database provisioned on 26 December under that limit would expire before 31 January.

1. Create a [Web Service](https://render.com/docs/web-services) from the published repository's main branch. Select [Docker](https://render.com/docs/docker) at the repository root. Leave the Docker Command empty so the image runs migrations and bootstrap. Choose the database region.
2. Set the health check path to `/ready`. Supply `DATABASE_URL` privately. Set `NODE_ENV=production`, `LLM_PROVIDER=local` and the exact HTTPS origin for `PUBLIC_URL`. Check the assigned hostname against [Render's external URL](https://render.com/docs/environment-variables) before testing browser mutations. Use the custom origin instead when serving from a custom domain.
3. Leave the platform's `PORT` in place. Verify how many trusted proxies are between the visitor and the app before setting `TRUST_PROXY_HOPS`. Run the external checks above and watch an order update in the browser through the deployed proxy. Confirm the service will stay available throughout judging.

This is a configuration example. The local production-mode test used a Docker stack behind a loopback HTTPS reverse proxy.

## Railway deployment

Railway can build the repository's root [Dockerfile](../Dockerfile) directly. Leave the build and start commands empty so the entry point handles migrations and bootstrap. Generate a public HTTPS domain on the app service. Set the target port to 3000 if setting `PORT=3000`. Use `/ready` as the health check path with a generous initial timeout for the download and seed.

1. Configure the exact HTTPS origin as `PUBLIC_URL`, or use `https://${{RAILWAY_PUBLIC_DOMAIN}}` after generating a domain. See [Railway's environment variables](https://docs.railway.com/variables/reference).
2. Store the direct connection string in `DATABASE_URL`. For [Railway Postgres](https://docs.railway.com/databases/postgresql) in the same project, reference `${{Postgres.DATABASE_URL}}` if the service is named Postgres. For [Neon](https://neon.com/docs/connect/connect-from-any-app), turn off connection pooling when copying the connection string. Keep TLS enabled for external databases.
3. Place the database near the application. Cart and checkout validation involve several sequential SQL queries. Cross-region round trips accumulate, particularly during group review. Check host logs for tool times if the browser is waiting for an update.
4. Keep the model key in the app's private environment. Verify first-boot outbound access to the catalogue and, when enabled, the model provider. Confirm the provider from turn usage because errors can trigger local fallback.
5. Check [Railway's current plan limits](https://docs.railway.com/pricing/free-plan) and project usage. Persistent database connections and the order worker can keep services active. Plan for trial expiry and review availability regularly. A successful health check establishes availability only at the time of the probe.

Run `BASE_URL=https://twiggy-genie-production-c88c502a.up.railway.app npm run smoke` from a trusted workstation to verify the current public deployment. This uses an isolated test identity and the commerce tools directly, without a model request.
