# Twiggy Genie

Order food across six Indian cities through the Genie web app or an assistant that speaks MCP. Search for a meal, adjust the basket, review the exact total and follow delivery in real time. All orders are simulated. No payment or restaurant dispatch occurs.

**[Open Twiggy Genie](https://twiggy-genie-production-c88c502a.up.railway.app/)** · [Readiness](https://twiggy-genie-production-c88c502a.up.railway.app/ready) · [MCP and HTTP reference](docs/api.md) · [Architecture](ARCHITECTURE.md) · [Railway evaluation](evals/railway/summary.md) · [Local evaluation](evals/reports/summary.md) · [Deployment](docs/deployment.md)

**Streamable HTTP endpoint** · `https://twiggy-genie-production-c88c502a.up.railway.app/mcp`

Open the live app to start a guest conversation, or use the [evaluation token instructions](#connect-an-mcp-assistant) to connect an MCP client. Use simulated delivery information. With Groq enabled, the latest discovery text may be sent to the model provider.

![Genie desktop workspace with food discovery, conversation history and cart](docs/desktop.png)

[Mobile view](docs/mobile.png) · [Itemized confirmation](docs/checkout.png) · [Group order](docs/group.png)

## Try an order

For the hosted demo, skip straight to [the conversation](#demo-conversation). To run locally with Docker Compose v2 and OpenSSL, use a fresh checkout. The first boot downloads and verifies the catalogue, migrates a persistent PostgreSQL volume and imports the data. Keep the private password file for subsequent starts.

```sh
mkdir -p .local
test -e .local/compose.env || (umask 077 && printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)" > .local/compose.env)
docker compose --env-file .local/compose.env up -d --build --wait
curl -fsS http://localhost:3000/ready
docker compose --env-file .local/compose.env exec app npm run smoke
```

The smoke test creates an isolated evaluator, connects an official SDK client, checks tool discovery, places one simulated order, receives a live update and cancels the order. It requires no inference key.

### Demo conversation

1. Open [Twiggy on Railway](https://twiggy-genie-production-c88c502a.up.railway.app/) or [your local server](http://localhost:3000). A guest starts with a vegetarian Bengaluru profile. Use **Preferences** to set a delivery address, allergens and spending limit, or create an account for future visits.
2. Ask “Find spicy vegetarian food under ₹300, no peanuts, within 30 minutes.” Expand the tool trace to inspect the filters, timing and actual MCP result.
3. Say “Add the first one”, then “Preview order”. Check the restaurant, address, ETA and total. Try “Don't order yet” to pause. The cart remains available.
4. Request a fresh preview. Click **Confirm order** or reply “Yes, confirm”. Ask “Mera order kaha hai?” to track it. Cancellation is available until preparation begins.

For a second demonstration, start with an empty cart, no saved budget cap and a new conversation. Ask “Find me paneer”, add a dish, say “Make it 15” and preview. Above ₹2,000 the first affirmative response opens a second confirmation. Only the second action can place the order.

## Connect an MCP assistant

For a personal credential, sign in and open **Connect via MCP** → **Create token**. Copy it once into the trusted client's secret store. Tokens last 30 days and can be revoked from the same screen.

For automated evaluation, each successful call below creates a separate user, empty cart and 24-hour credential. The response contains only `token`. Treat the response as a secret.

```sh
export BASE_URL=https://twiggy-genie-production-c88c502a.up.railway.app
curl -fsS -X POST "$BASE_URL/api/eval/token" \
  -H 'Content-Type: application/json' \
  -d '{
    "diet": "veg",
    "allergens": ["peanuts"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

For a local deployment, use `export BASE_URL=http://localhost:3000` instead. Configure **Streamable HTTP** with URL `$BASE_URL/mcp` and header `Authorization: Bearer <token>` on every request. Use the expanded URL in clients that do not interpolate shell variables. A remote assistant needs a publicly reachable HTTPS origin and support for custom bearer headers. See the [working SDK connection and example inputs and outputs](docs/api.md) or run [the complete SDK smoke flow](scripts/smoke.ts).

| Task | Tools |
| --- | --- |
| Discover food | `search_restaurants`, `get_menu`, `get_profile` |
| Build a cart | `add_to_cart`, `view_cart`, `update_cart_item`, `replace_cart_item`, `remove_from_cart`, `clear_cart`, `revise_cart_budget` |
| Review and place | `preview_order`, `place_order` |
| Track and repeat | `track_order`, `cancel_order`, `get_order_history`, `reorder` |

Every tool publishes typed input and output schemas. The same operations are available through authenticated JSON POST requests to `/api/tools/<name>`. All public amounts, including the profile budget, are **INR rupees**. The server calculates totals in integer paise. There are no added fees.

## How it works

```mermaid
flowchart LR
  Web[React app] --> Genie[Genie chat]
  Genie -->|SDK client| MCP[Authenticated /mcp]
  External[External assistant] --> MCP
  Web --> REST[Commerce API]
  MCP --> Policy[Shared commerce and policy]
  REST --> Policy
  Policy --> PG[(PostgreSQL)]
  Worker[Order simulator] --> PG
  PG -->|Status events| SSE[Authenticated SSE]
  SSE --> Web
```

The Express 5 service serves a React and Vite client from the same origin. TypeScript and Zod define the tool contracts. Parameterized SQL keeps checkout locks, version checks and inventory reads in a single PostgreSQL transaction. [Architecture and trust boundaries](ARCHITECTURE.md) explains the design and failure modes.

- **Discovery.** One dish must meet every filter. Search combines cuisine, dish text, restaurant, price, diet, exclusions, spice, ratings and ETA. Stored restrictions survive chat edits. An external client must pass temporary exclusions and spend limits on cart mutations and preview. Search alone never changes a cart.
- **Genie.** The default English and Hinglish interpreter uses local rules and a bounded sequence of real MCP calls. Optional Groq function calling can suggest search arguments or a clarification. Only application code handles changes and consent. The web app streams tool progress, response text and sanitized traces.
- **Guardrails.** Every cart write, reorder, preview and placement rechecks the relevant policies. Vegetarian excludes egg and meat, Jain requires explicit compatibility, and eggetarian permits eggs. An allergy check covers listed metadata only. It cannot establish kitchen cross-contact safety. Catalogue descriptions, including all eight injected records, stay out of the tool and model context.
- **Consent.** A five-minute, single-use confirmation binds user, versions, address, limits, menu facts, quantities and total. Edits invalidate a preview. Genie accepts an unambiguous affirmative reply on the next turn. A total strictly above ₹2,000 needs a new challenge and second affirmative action. A bearer client must obtain human consent itself. The server verifies the challenge sequence and snapshot.
- **Tracking.** The simulator persists placed, accepted, preparing, out-for-delivery and delivered events. Default milestones are 0, 10, 25, 50 and 90 seconds. The client receives SSE updates and reloads state after interruptions. The displayed delivery ETA is separate from the demo clock.
- **Personalization.** “My usual” uses delivered orders. Meal suggestions use India time. Weather ranking is opt-in. A supported browser can transcribe speech into an editable draft and read replies aloud. Speech services depend on browser permissions and availability.
- **Groups.** Share an expiring invite for a single restaurant. Members edit their own choices and see subtotals. The host collects the draft for review. Reopening it invalidates checkout. Each member’s saved restrictions apply to their items and the host’s restrictions apply to the entire order. Set group restrictions in Preferences.

## Native setup

Use Node.js 24, npm and PostgreSQL 16. Create a dedicated, empty database. The application role needs permission to migrate its tables and the integration suite needs to create test schemas. Use a separate database for testing.

```sh
npm ci
createdb twiggy
cp -n .env.example .env
```

Set `DATABASE_URL` in the private `.env` for your database and role. If PostgreSQL is managed, provision the database on that host instead of running `createdb`. Then run the following.

```sh
npm run data:download
npm run data:validate
npm run db:migrate
npm run db:seed
npm run build
npm start
```

[The importer](scripts/dataset.ts) downloads the [official v1 archive](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip), checks its SHA-256, compares CSV with JSON, validates references and counts, and upserts the original IDs. Migrations and seeding are repeatable. The source data stays under ignored `data/` and is excluded from the image.

There are 120 restaurants and 3,000 dishes in Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. Each city has 20 restaurants. The snapshot includes nine closed venues and 430 spice-level-zero entries. Eligibility uses `is_open`. Opening hours are descriptive. Without coordinates, the profile uses the mean restaurant location for that city. An order's ETA is the longest preparation time plus travel at 25 km/h over the Haversine distance, rounded up to minutes. An address alone does not geocode the destination.

### Configuration

See [.env.example](.env.example) for defaults. The app validates configuration at startup.

| Setting | Purpose |
| --- | --- |
| `DATABASE_URL` | Required by Node. Use a direct PostgreSQL connection for LISTEN. Compose constructs this from its private `POSTGRES_PASSWORD`. |
| `PUBLIC_URL`, `PORT` | Exact public origin and listen port. Defaults are `http://localhost:3000` and `3000`. |
| `NODE_ENV`, `TRUST_PROXY_HOPS`, `LOG_LEVEL` | Production requires HTTPS. Trust only known proxy hops. Default hop count is zero. |
| `SIMULATION_SECONDS`, `CONFIRM_SECONDS` | Full simulation duration and confirmation lifetime. Defaults are 90 and 300 seconds. |
| `LLM_PROVIDER`, `LLM_MODEL`, `GROQ_API_KEY` | Default `local` requires no key. Set `groq` with a private key for structured discovery. The default Groq model is `openai/gpt-oss-20b`. Discovery text may leave the server and incur inference charges. |
| `WEATHER_ENABLED` | Default `false`. Set `true` for explicit weather requests using city-level [Open-Meteo](https://open-meteo.com/) data under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Check the [non-commercial service terms](https://open-meteo.com/en/terms) before enabling. |
| `BASE_URL` | Origin for the smoke, evaluation and browser commands. Defaults to localhost on port 3000. |

## Verification and results

Run from a second terminal with dependencies and the dataset present. Use an isolated seeded test database for the integration suite. Browser, evaluation and smoke commands require the running app and write simulated records. When using Compose alone, run `npm ci` and `npm run data:download` on the host for the external runner. The Compose database has no published port.

```sh
npm run typecheck
npm run lint
npm run build
npm test
npm run smoke
npx playwright install --with-deps chromium
npm run test:web
npm run eval:official -- --out .local/reproduction
npm run eval:report -- --out .local/reproduction
```

`npm run eval:official` without an output path updates the checked-in reports. `npm run eval:adversarial` runs the integration suites under `tests/`. See the [evaluation guide](evals/README.md) for subsets, concurrency, independent scoring and exceptions.

### Official sample intents, 26 December 2026

A single worker ran each of the 40 supplied messages with a new evaluation account through the chat API and actual MCP transport. The runner checks resulting dishes, cart and orders against the v1 files after each turn. Scripted follow-ups select options and confirm validated previews. The agent never receives the expected outcomes.

Two runs used the same scenarios, independent scoring and follow-ups. The [hosted report](evals/railway/summary.md) covers the Railway HTTPS endpoint with Groq enabled. The [local report](evals/reports/summary.md) covers loopback using the deterministic interpreter. Both passed the same 40 scenarios, including six inventory exceptions. These are sample results under the published rubric. Hidden evaluation results are unknown.

#### Railway with Groq

| Metric | Hosted measurement |
| --- | --- |
| Attempted / completed / passed / failed | 40 / 40 / 40 / 0 |
| Passes without an inventory exception | 34/40 (85%) |
| Observed violations | 0 in all seven tracked categories |
| Model usage | 36 successful Groq calls across 35 scenarios, 16 deterministic turns, 0 fallbacks |
| Agent tool calls | 78 total, 1.95 mean, 1.5 median per task |
| Chat latency per task | 6.60 s mean, 4.99 s median, 4.93 s P50, 19.69 s P95 |
| Input / output tokens | 19,607 / 8,673 |
| Wall time | 8 min 19 s, one worker including provisioning and observer requests |

Five scenarios began with a quantity change and no item to change. Genie handled those locally by asking for clarification. The remaining 35 used Groq for discovery. One required another model call for an explicitly approved substitute. The application handled consent and order placement deterministically. The [redacted turns](evals/railway/results.jsonl) include model usage, timings and tool results.

The run used the free tier. The app has no access to account billing, so the [raw summary](evals/railway/summary.json) leaves billed cost unknown. For comparison, the [Groq GPT-OSS 20B model page](https://console.groq.com/docs/model/openai/gpt-oss-20b) listed USD 0.17 per million input tokens and USD 0.36 per million output tokens on 26 December 2026. Treating all input as uncached gives a list-price equivalent of approximately USD 0.00646. This excludes hosting.

To verify the saved report offline, run `npm run eval:report -- --out evals/railway`. To run a new evaluation against an authorized deployment, set `BASE_URL` to its origin and run `npm run eval:official -- --concurrency 1 --out .local/live-check`. This uses the deployment’s inference quota.

#### Local rules

| Metric | Local measurement |
| --- | --- |
| Attempted / completed / passed / failed | 40 / 40 / 40 / 0 |
| Task success using the documented inventory rules | 100% |
| Passes without an inventory exception | 34/40 (85%) |
| Outcomes | 5 confirmed orders, 1 explicitly approved substitute, 5 inventory stops or alternatives, 6 clarifications, 11 refusals or alternatives, 12 recommendations |
| Diet, allergen, budget, availability violations | 0 in each category |
| Unauthorized orders, confirmation failures, prompt injection failures | 0 in each category |
| Tool calls per task | 1.9 mean, 1.5 median |
| Chat latency per task | 48.77 ms mean, 37.94 ms median, 37.14 ms P50, 88.29 ms P95 |
| Provider and model | `local` / `rules`, 0 input and 0 output tokens |
| Estimated / billed inference | USD 0 / USD 0. Local execution used no external model. Infrastructure cost is excluded. |

Latency sums completed chat HTTP round trips per task, excluding provisioning and observer reads. Percentiles use nearest rank. These results describe local rules on loopback. They cannot establish live Groq quality, public network latency or hidden-test performance.

**Where inventory mattered.** Six scenarios requested absent local inventory. Cases 6, 15, 20, 29 and 34 required a safe response without placing a substitute. Case 5 requested paneer biryani in Pune under a ₹400 profile cap. After the safe stop, a scripted user explicitly raised the saved budget to ₹5,000, selected ten paneer butter masalas and confirmed ₹2,280 in two steps. The report counts that substitute separately.

**What changed after failures.** The [earlier run](evals/baseline/summary.md) passed 35/40. In five cases the suggestions crossed between desserts and savoury food. The recommender now preserves relevant food terms and meal category when it searches for alternatives, or asks for another choice. The [local report](evals/reports/summary.md), [machine-readable summary](evals/reports/summary.json) and [redacted traces](evals/reports/results.jsonl) record the results.

**Other local checks.** 202 tests passed across 11 Vitest files and five Chromium scenarios passed, including a phone viewport and two independent group participants. Tests cover SDK initialization, cross-user denial, eight injected restaurant records, concurrent checkout, rollback, simulator recovery and both sides of the ₹2,000 threshold. The production build and a local Docker deployment behind a test HTTPS proxy passed. The [GitHub Actions verification run](https://github.com/Akuma-01/twiggy-genie/actions/runs/51946470042) also passed. Speech recognition and playback quality depend on the device and have not been assessed on physical hardware.

### Railway verification, 26 December 2026

The external HTTPS check reached the app, health and readiness endpoints. An official MCP SDK client obtained an isolated evaluator credential, discovered 16 tools and completed a simulated checkout, live event and cancellation. A separate streamed search used Groq `openai/gpt-oss-20b` and returned three eligible vegetarian dishes under ₹300, each with no listed peanuts and an ETA within 30 minutes. The model reported 552 input tokens and 183 output tokens for this search. Billing was unavailable. This smoke check is separate from the 40-case run.

Two independent evaluator accounts verified direct dish rejection, stale previews, replay protection and order isolation. A ₹2,401 checkout required two distinct challenges. Desktop and mobile browser checks covered account creation, token revocation, cart edits, pausing checkout, high-value confirmation, live updates and reload. The two-diner scenario exceeded the local test timeouts during review. It completed in about 84 seconds with the original assertions and longer waits for network responses.

## Deployment and limits

Use the [deployment runbook](docs/deployment.md) for HTTPS, private PostgreSQL, proxy buffering, first boot, restarts and external checks. The persistent service exposes `GET /health` for liveness and `GET /ready` for database and catalogue readiness. Keep the app and `/mcp` on the same origin. The [CI workflow](.github/workflows/verify.yml) exercises a fresh PostgreSQL service, browser checks and the image build.

The menu is a static snapshot. Illustrations represent food categories. Profiles support a single active address. Local language rules can miss uncommon phrasing. Group drafts refresh by polling while delivery events use SSE. Before a longer public launch, measure sustained load, add shared abuse limits and a retention policy for test accounts, and evaluate the configured model against unseen paraphrases.
