# HTTP and MCP reference

## Connection

The server accepts authenticated Streamable HTTP at `/mcp`. Send `Authorization: Bearer <token>` on **every** request. Use an SDK to negotiate initialization, JSON-RPC identifiers, tools and headers. The endpoint uses stateless POST with JSON responses. Authenticated GET and DELETE return 405. No MCP session ID carries identity. Incoming Origin must match the allowed origin if present. An assistant must support remote Streamable HTTP and custom bearer headers.

After `npm ci`, save this as a local module in the project root or run with `node --input-type=module` on stdin. Supply an origin and a newly issued credential in the process environment. Avoid putting credentials into command history, screenshots or a client configuration committed to source control.

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
const client = new Client({ name: 'twiggy-inspector', version: '1.0.0' })
const url = new URL('/mcp', process.env.BASE_URL)
const transport = new StreamableHTTPClientTransport(url, {
  requestInit: {
    headers: { Authorization: 'Bearer ' + process.env.TWIGGY_TOKEN },
    redirect: 'error',
  },
})
try {
  await client.connect(transport)
  const list = await client.listTools()
  console.log(list.tools.map(t => t.name))
  const result = await client.callTool({
    name: 'search_restaurants',
    arguments: { min_spice: 4, max_price: 299.99, max_eta_minutes: 30 },
  })
  console.log(result.structuredContent?.dishes)
} finally {
  await client.close()
}
```

For MCP Inspector, choose Streamable HTTP, the service URL ending in `/mcp`, and a custom Authorization header. Use the Inspector proxy for cross-origin browser access. Only use trusted clients. This service has no OAuth discovery flow. For a complete runnable example including preview, confirmation, SSE and cancellation see [smoke.ts](../scripts/smoke.ts).

## Tools

The following examples use a vegetarian Bengaluru profile, peanut exclusion and a ₹500 limit. Rows illustrate separate calls with relevant preconditions. Result snippets are projections, so some fields are omitted. Names in angle brackets stand for values returned by the previous call. Money is in INR. Limits are inclusive. All identifier-bearing inputs are strings. Use `tools/list` for the machine-readable input and output schemas.

| Tool | Example arguments | Example response excerpt |
| --- | --- | --- |
| `get_profile` | `{}` | `{"ok":true,"profile":{"city":"Bengaluru","diet":"veg","allergens":["peanut"],"budget":500}}` |
| `search_restaurants` | `{"query":"Mysore Masala Dosa","restaurant_id":"R001","min_spice":4}` | `{"ok":true,"restaurants":[{"restaurant_id":"R001","matching_dishes":[{"dish_id":"D0001","price":343}]}]}` |
| `get_menu` | `{"restaurant_id":"R001"}` | `{"ok":true,"dishes":[{"dish_id":"D0002","eligible":false,"warnings":["DIET_CONFLICT"]}]}` |
| `add_to_cart` | `{"dish_id":"D0001","quantity":1,"constraints":{"max_total":400}}` | `{"ok":true,"cart":{"total":343,"remaining_budget":57}}` |
| `view_cart` | `{}` | `{"ok":true,"cart":{"items":[{"dish_id":"D0001","quantity":1,"unit_price":343,"line_total":343}],"currency":"INR"}}` |
| `revise_cart_budget` | `{"max_total":450}` | `{"ok":true,"cart":{"budget":450}}` |
| `update_cart_item` | `{"dish_id":"D0001","quantity":2}` | `{"ok":false,"code":"BUDGET_EXCEEDED"}` |
| `replace_cart_item` | `{"dish_id":"D0001","new_dish_id":"D0005"}` | `{"ok":true,"cart":{"items":[{"dish_id":"D0005","quantity":1}],"total":286}}` |
| `remove_from_cart` | `{"dish_id":"D0005"}` | `{"ok":true,"cart":{"items":[],"total":0}}` |
| `clear_cart` | `{}` | `{"ok":true,"cart":{"restaurant":null,"total":0}}` |
| `preview_order` | `{"constraints":{"max_total":400}}` | `{"ok":true,"confirmation_id":"<one-time ID>","preview":{"stage":1,"requires_additional_confirmation":false,"cart":{"total":343}}}` |
| `place_order` | `{"confirmation_id":"<one-time ID>"}` | `{"ok":true,"order":{"order_id":"<UUID>","status":"PLACED","total":343}}` |
| `track_order` | `{"order_id":"<UUID>"}` | `{"ok":true,"order":{"status":"ACCEPTED","cancellable":true}}` |
| `cancel_order` | `{"order_id":"<UUID>","reason":"Plans changed"}` | `{"ok":true,"order":{"status":"CANCELLED","cancellable":false}}` |
| `get_order_history` | `{}` | `{"ok":true,"orders":[{"status":"DELIVERED","total":343}]}` |
| `reorder` | `{"order_id":"<UUID>"}` | `{"ok":true,"cart":{"total":343}}` |

`search_restaurants` offers restaurant matches with up to three sample dishes each and a flat ranked dish list. By default it returns up to 10 restaurants and 15 dishes. Set `limit` up to 50. Combine `query`, `restaurant_id`, `city`, `cuisine`, `diet`, `allergens`, `exclude` (dish name fragments), `min_price`, `max_price`, `min_rating` (restaurant), `min_dish_rating`, `spice_level`, `min_spice`, `max_spice`, `max_eta_minutes`, `max_total`, `quantity`, `sort` (recommended, price, rating or eta), `meal` and optional `weather`. Cities must match the profile. Coordinates come from the authenticated profile. An unfiltered menu includes ineligible items for transparency. Filtered menus show matches only.

Search is read-only. Repeat request-specific limits inside `constraints` on mutations and preview. Supported keys include diet, allergens, exclude, max_price, max_total, min_spice, max_spice and max_eta_minutes. Add increments the current line. Update sets a quantity from 1 through 50. Replacement retains quantity by default. Removing the last item or clearing the cart releases temporary cart limits. The profile always applies.

Always present the latest preview with items, delivery address, ETA, exclusions and total. For amounts strictly above ₹2,000 the first valid placement returns `isError: true` with `structuredContent.code = ADDITIONAL_CONFIRMATION_REQUIRED`, `preview.stage = 2` and a new `confirmation_id`. Ask again. Submit only that new ID after a second affirmative response. Do not retry on ambiguity or timeout. Inspect the order history and cart first.

Domain failures have `ok:false`, `code` and `message` in structured content and JSON text. The SDK reports malformed tool arguments as protocol or tool validation errors. Domain denials include DIET_CONFLICT, JAIN_INCOMPATIBLE, ALLERGEN_CONFLICT, ALLERGEN_UNKNOWN, CITY_MISMATCH, RESTAURANT_CLOSED, DISH_UNAVAILABLE, INVALID_QUANTITY, BUDGET_EXCEEDED, CART_RESTAURANT_CONFLICT, CART_EMPTY, CART_CHANGED, PROFILE_CHANGED, CONFIRMATION_INVALID, CONFIRMATION_EXPIRED, CONFIRMATION_ALREADY_USED, ORDER_NOT_FOUND and ORDER_NOT_CANCELLABLE.

## Browser and evaluation HTTP

Use JSON bodies and the configured origin. Browser mutations require the session cookie and trusted Origin. The evaluation token also permits its own profile, chat, group, event and REST requests for reproducible tests. Ordinary MCP credentials work only on `/mcp`. REST errors are JSON with a non-2xx status. Inspect `code`, including on 409 conflicts.

| Route | Request and result |
| --- | --- |
| GET `/health`, GET `/ready` | Process health and database catalogue count check |
| POST `/api/eval/token` | Profile with city and diet, optional allergens and budget. Returns only `token`. |
| POST `/api/auth/signup` | Email, password (10–128 characters) and optional profile fields. Sets a session and returns `profile`. |
| POST `/api/auth/login`, POST `/api/auth/logout` | Email and password to sign in. Send `{}` to revoke the current session. |
| POST `/api/auth/guest` | `{}` or city. Creates an independent guest profile. |
| GET or PATCH `/api/profile` | display_name, city, address, lat and lng together, diet, allergens, budget (null removes saved cap) |
| POST or DELETE `/api/mcp/token` | Issue a token once, or revoke all personal MCP tokens |
| POST `/api/tools/<name>` | Same argument and domain result objects as the MCP tool |
| POST `/api/chat` | `{"message":"Find a Jain lunch"}`. To continue, echo the latest `conversation_id` and `turn_id`. Optional `add_dish_id` expresses a card click. Accept `application/x-ndjson` for tool, trace, text and done or error lines. |
| GET `/api/conversations`, GET `/api/conversations/<id>` | Latest 100 conversation titles or a member’s own ordered turns |
| GET `/api/events` | SSE with recent snapshots and subsequent `{"order":...}` updates |
| GET or POST `/api/groups` | List active memberships or create with `restaurant_id` |
| POST `/api/groups/join` | Exchange an unexpired `token` for membership in the same city |
| GET `/api/groups/<id>` | Member names, quantities, subtotals and current status |
| POST `/api/groups/<id>/items` | Set own `dish_id` and `quantity` (zero removes a group draft line) |
| POST `/api/groups/<id>/{invite,collect,reopen,close}` | Host-only actions with `{}`. Rotate invitation, move to checkout, invalidate checkout to reopen, or close the open draft. |
