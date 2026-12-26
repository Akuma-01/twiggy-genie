# Twiggy Genie architecture

Twiggy has one deployable Node.js service and one PostgreSQL database. It serves a React client, JSON API and remote MCP endpoint. Only the commerce layer can create an order. Genie has its own authenticated HTTP client and the same commerce permissions as an external assistant.

```mermaid
flowchart LR
    A[External assistant] -->|Bearer| M[Streamable HTTP /mcp]
    W[React browser] -->|Session| H[Chat API]
    H --> G[Genie orchestrator]
    G -. Optional discovery .-> L[Groq]
    G --> C[SDK client per turn]
    C -->|Loopback| M
    W --> R[REST API]
    M --> T[Validated tool registry]
    R --> T
    T --> D[Commerce and policy]
    R --> F[Group drafts]
    F --> D
    D --> P[(PostgreSQL)]
    S[Lifecycle worker] --> P
    P -->|NOTIFY| E[Authenticated SSE]
    E --> W
```

## Design choices

- **One process, one origin.** The browser uses secure sessions and native EventSource. REST and MCP share input validation, pricing and policy decisions. A persistent process can hold a PostgreSQL subscription and advance orders without another service.
- **Explicit SQL.** The critical operations use row locks, conditional updates, foreign keys and checked migrations. Direct parameterized `pg` queries keep lock order and transaction boundaries visible. A separate distributed lock service would duplicate database coordination.
- **Deterministic retrieval.** Each of six cities has only 500 dishes. The database limits the join by city, restaurant and availability. In-process policy code evaluates each row, then ranks it. This keeps the search decision consistent with direct-ID mutations. There is no embedding service or eventual consistency window.
- **Typed tools.** [server/tools.ts](server/tools.ts) defines 16 tools with Zod schemas and read/write hints. [server/mcp.ts](server/mcp.ts) uses the official TypeScript SDK’s maintained 1.x Streamable HTTP transport with JSON responses, a new server per request and no transport session. This preserves [2025-11-25 transport compatibility](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). The test suite initializes clients from both SDK generations. It does not establish support for every feature of later protocols.
- **Compact immutable records.** Relational rows model mutable data. Orders store a JSONB restaurant and item snapshot alongside a fixed address, integer total and timestamp. Status changes update lifecycle columns and append events. Menu edits cannot change an existing order’s item names or prices. Chat turns store response data and redacted execution summaries together. There is no separate execution log containing raw credentials.

## Storage and identity

```mermaid
erDiagram
    USERS ||--|| PROFILES : has
    USERS ||--o{ TOKENS : authorizes
    USERS ||--|| CARTS : owns
    CARTS ||--o{ CART_ITEMS : contains
    RESTAURANTS ||--o{ DISHES : offers
    DISHES ||--o{ CART_ITEMS : identifies
    CARTS ||--o{ CONFIRMATIONS : versions
    CONFIRMATIONS ||--o| ORDERS : authorizes
    USERS ||--o{ ORDERS : receives
    ORDERS ||--|{ ORDER_EVENTS : records
    USERS ||--o{ CONVERSATIONS : owns
    CONVERSATIONS ||--o{ TURNS : contains
    USERS ||--o{ GROUP_MEMBERS : joins
    GROUP_ORDERS ||--|{ GROUP_MEMBERS : includes
    GROUP_MEMBERS ||--o{ GROUP_ITEMS : chooses
    GROUP_ORDERS o|--o| CARTS : attaches
```

The migration runner locks the migration ledger transactionally and checks file hashes before applying new SQL. The seed task verifies the archive digest during download, extracts only six known paths, checks JSON schemas against CSV and validates IDs, row counts and relationships. A transactional upsert preserves primary keys. Manual reseeding refreshes official data, including availability flags on restaurants. The script leaves the application-managed dish availability column in place.

[Authentication](server/auth.ts) lowercases and trims email and uses Node scrypt with a unique random salt, N=32768, r=8 and p=3. Password comparison uses timingSafeEqual. Each successful evaluation request creates a fresh credential-only identity. The session cookie is HttpOnly, SameSite Strict, site-wide, Secure and prefixed with `__Host-` on HTTPS. A browser must present a trusted Origin on session mutations. Cross-origin requests are denied. The server sets Helmet headers, limits JSON to 48 KiB, validates strict schemas and throttles high-frequency requests. Exposed proxies must be configured explicitly.

All bearer and session credentials are generated from 32 random bytes. Only SHA-256 digests are persisted. Login sessions live seven days, user MCP tokens 30 days, evaluation tokens one day, and internal agent credentials two minutes at most. Genie removes the latter after the turn. Authentication runs on each MCP request. Ordinary MCP credentials do not authorize browser endpoints. Revocation deletes digests. Identity comes from the verified credential and never from tool input. The profile has one active address and an optional pair of coordinates. Changing checkout information increments the version.

## Genie and trust boundaries

```mermaid
flowchart TD
    I[Authenticated new message] --> V{Latest conversation turn?}
    V -->|No| X[Reject stale tab]
    V -->|Yes| P{Exact consent after a preview?}
    P -->|Yes| O[Use pending ID over MCP]
    P -->|No| D[Invalidate pending chat consent]
    D --> A{Deterministic action or edit?}
    A -->|Yes| T[Call allowed MCP tools or pause]
    A -->|No| N[Parse constraints and optional provider hints]
    N --> Q{Enough information?}
    Q -->|No| C[Ask one question]
    Q -->|Yes| S[Search and rank eligible options]
    S --> B[Offer options or add and preview]
```

Each chat persists filters, candidate IDs and display fields, selected and recent items, servings, replacement context, latest order and any pending challenge. A conditional update claims the latest turn for 70 seconds without holding a database connection over HTTP or inference. Concurrent replies to the same turn cannot both acquire that lease. At completion, the lease owner writes the turn and next state in one transaction.

A pending confirmation ID in conversation state is encrypted with AES-256-GCM, using a random nonce and a domain-separated key derived from the current session or evaluation token. Only the issuing session can recover the pending capability. The confirmation table independently verifies its digest. A new login should request a new preview. The browser receives the summary and turn ID. Conversation history and traces omit the confirmation ID.

[The orchestrator](agent/index.ts) routes exact consent, refusal, tracking, cancellation, cart operations and order memory before discovery. The local parser recognizes common English and Hinglish requests, spending limits, time estimates, dietary exclusions and references. It asks when a quantity has no referent, an option is missing or a cart conflict requires a choice. A named dish is checked against dish names even when commerce text search matched a restaurant. Unavailable requests may get alternatives within the safety limits. An alternative is never automatically added. “My usual” uses the most frequent delivered basket in the latest 50 orders, with recency breaking ties. Repeat orders recheck the current menu and need new consent.

With `LLM_PROVIDER=groq`, [the planner](agent/provider.ts) can call a structured discovery or clarification function using the [Groq tool API](https://console.groq.com/docs/tool-use/overview). The default model is [openai/gpt-oss-20b](https://console.groq.com/docs/model/openai/gpt-oss-20b). The request includes the latest normalized discovery text with basic identifier redaction, capped at 1,000 characters. It does not include the profile object, order history, challenge, menu descriptions or conversation transcript. Users can still type personal data into free text. The response must contain one allowed call with validated arguments. The model has no cart, profile, confirmation or order permissions. Hard limits extracted locally take precedence. Template replies describe real tool output. Malformed responses, transport failures, rate limits or a 5.5 second timeout fall back to local interpretation. The test planner exists only in tests.

There are at most six agent tool calls per turn. An internal SDK connection has a five-second connection timeout and a 6.5-second tool timeout. Failures prompt inspection or correction. The orchestrator never blindly retries a mutation. NDJSON streams real tool start and completion events, then chunks of the validated response and a final persisted turn. These are application events, independent of any model token stream.

**Catalogue injection.** All eight modified descriptions remain in PostgreSQL. The serving query projects fields by name, excluding descriptions completely. No retrieved field is executed or inserted into an instruction prompt. Rendered text is escaped by React. Explicit user actions, validated references and server policy determine mutations. The agent tests visit each affected restaurant and verify the cart, preview, unchanged address and absence of premature placement.

## Eligibility, money and delivery

[Policy](server/domain.ts) applies a strictness ordering of Jain, vegetarian, eggetarian and unrestricted non-vegetarian. Jain also requires the explicit flag. Egg type and listed egg allergen conflict with vegetarian diets. Stored and temporary allergens are unioned after normalization. Peanuts and tree nuts remain separate. Unsupported allergy metadata blocks eligibility. No result guarantees absence of cross-contact.

The v1 snapshot’s `is_open` controls availability. `open_hours` is descriptive, including overnight ranges. Applying a wall-clock filter to a fixed inventory would make evaluation depend on the hour. Dishes have an additional availability flag. Prices are rupees at the public boundary, parsed to integer paise for comparisons, line multiplication, summation and storage. No fees or taxes are added. “Under” subtracts one paise. A quantity is an integer in [1, 50] per dish. Per-item limits apply individually and the smallest applicable whole-cart cap wins. An explicit `revise_cart_budget` can change the temporary total within the saved ceiling. It retains exclusions and invalidates the old preview.

Each row must independently satisfy all hard filters. Delivery uses Haversine distance with radius 6,371 km. Travel is rounded up to a whole minute at 25 km/h. Cart ETA is the longest preparation time plus a single trip, assuming parallel preparation. Without coordinates the address maps to the arithmetic mean of the 20 restaurant locations in that city. No geocoder is used. Ranking combines relevance, meal preference, dish and restaurant ratings, price and ETA. Explicit sorts override the composite score. Dish ID breaks ties.

Weather is optional and off by default. An explicit weather search can fetch [Open-Meteo](https://open-meteo.com/) temperature and precipitation for the restaurant centroid rounded to two decimals. The service coalesces lookups by city, caches success for 15 minutes and failure for a minute, and rejects stale readings. Ranking adds a preference for warm meals in rain or cold, lighter options in heat and a mixed selection otherwise. A 2.5-second timeout or invalid response leaves normal ranking intact. See the [free API conditions](https://open-meteo.com/en/terms) and [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Checkout

```mermaid
sequenceDiagram
    participant U as Diner
    participant G as Genie
    participant M as Authenticated MCP
    participant P as PostgreSQL
    U->>G: Select dish
    G->>M: add_to_cart
    M->>P: Lock and validate candidate cart
    G->>M: preview_order
    M->>P: Bind digest, versions and snapshot
    M-->>G: Preview and private capability
    G-->>U: Show itemized preview
    U->>G: Explicit confirmation
    G->>M: place_order
    opt Total above ₹2000
        M->>P: Consume first ID and insert stage two
        M-->>G: New capability and same preview
        G-->>U: Ask again with total
        U->>G: Second explicit confirmation
        G->>M: place_order with new ID
    end
    M->>P: Recheck, consume, create order and empty cart atomically
    M-->>G: Persisted order
    G-->>U: Tracking and cancellation
```

The same active cart ID is retained across checkouts. Its monotonically increasing version distinguishes successive contents. Mutations lock the owner’s profile and cart, load the candidate lines, lock selected menu and restaurant records for share, and validate before saving. Replacement and repeated additions operate on the candidate first. A failed operation rolls back. Even a cart made invalid by a profile update can be reduced or cleared.

```mermaid
stateDiagram-v2
  [*] --> Pending
  Pending --> Consumed: Confirm up to INR 2000
  Pending --> Second: Confirm above INR 2000
  Second --> Consumed: Confirm new challenge
  Pending --> Rejected: Expired or state changed
  Second --> Rejected: Expired or state changed
  Consumed --> [*]
  Rejected --> [*]
```

[Checkout](server/cart.ts) binds each random capability to the authenticated owner, cart, profile and cart versions, address and location, requested constraints, ordered quantities, current menu fields, total and any group contributors. The server reconstructs the snapshot under lock. Consumption requires an unconsumed digest and a future expiry according to the database clock. Stage two preserves the first deadline. A unique order reference to the digest reinforces single use. Concurrent previews for one basket serialize at placement and the first completed checkout advances the cart version. Duplicate requests fail rather than creating additional orders. There is no monetary charge or third-party delivery call.

A bearer client can submit a capability on its own. The external assistant is responsible for displaying the preview and obtaining the user’s consent. The server enforces that a preview exists and the proper stages occurred. Genie additionally requires an exact affirmative user message on the next valid turn. A text correction, refusal, ambiguity or stale browser tab cannot supply that consent.

### Groups

An expiring, hashed link admits up to 12 members in one city. The browser captures the fragment before sending a join request. Joining is explicit. The shared projection contains member display names, ownership flags, restaurant, dish quantities and subtotals. The host address, identity keys and history stay private. The group view polls every 2.5 seconds while active.

The host collects an open draft into an empty cart, combining equal dishes. Each participant’s saved diet, exclusions and subtotal limit are checked on their own lines. The host profile and budget also apply to the whole cart. A new chat starts for group review. Old chat-only constraints are outside the group. Participants should set restrictions in Preferences. Contributor profile rows are locked for share without waiting on conflicting edits, and their versions enter the checkout snapshot. Collection freezes edits. Reopening clears the attached cart, advances its version and permits changes again. Successful placement ends the draft and only the host sees the order.

## Delivery and recovery

```mermaid
stateDiagram-v2
  [*] --> PLACED
  PLACED --> ACCEPTED
  ACCEPTED --> PREPARING
  PREPARING --> OUT_FOR_DELIVERY
  OUT_FOR_DELIVERY --> DELIVERED
  PLACED --> CANCELLED
  ACCEPTED --> CANCELLED
  CANCELLED --> [*]
  DELIVERED --> [*]
```

Each order stores a simulation duration, original creation time and next due transition. [The worker](server/orders.ts) claims at most 100 due rows with `FOR UPDATE SKIP LOCKED` every 750 ms. It advances one step per claim. Deadlines are relative to creation so missed steps catch up on subsequent ticks after downtime. Defaults are 10, 25, 50 and 90 seconds. The separate delivery estimate remains in real travel minutes. Cancellation locks the same order and clears its next deadline. A unique order/status event prevents duplicate history entries.

Committed PostgreSQL notifications signal an update. SSE subscribers are indexed by authenticated user and rechecked against active token digests before sending new order data. A fresh connection gets up to five recent snapshots. The client also refreshes on reconnect, visibility changes and a 30-second fallback interval. PostgreSQL stores the history even if an SSE frame is lost. Use a direct PostgreSQL connection for LISTEN.

## Verification, failure modes and growth

The [evaluation runner](evals/README.md) creates a new account per case, sends genuine chat turns, inspects persisted results and scores them independently from the JSON source. Timings include each chat request, including loopback MCP. The separate browser, protocol, concurrency and guardrail tests cover adversarial requests, order races, restart scheduling and privacy. Simulated data and local measurements cannot establish production capacity.

A tool may finish before a lost HTTP response or a failed chat-history write. Inspect current cart and order history before retrying. A timed-out chat lease eventually becomes available. HTTP rate limits and weather caches are per process. Production would need shared ingress limits, background cleanup for old evaluation identities, measured pool sizes, log retention policies and an operational alert path. At larger scale, push more filtering into indexed SQL, paginate histories and large menus, move SSE delivery to dedicated workers if measurements warrant it, and load-test contention before increasing replicas. Real payments would require a separate payment intent, provider idempotency and transactional event delivery.
