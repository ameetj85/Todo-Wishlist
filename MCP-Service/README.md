# MCP-Service

A Next.js service that gives AI models access to a user's wishlist and todos. It has two routes.

| Route | What it is |
|---|---|
| `POST/GET/DELETE /mcp` | MCP server (Streamable HTTP), built with Vercel's `mcp-handler`, for MCP clients such as Claude Desktop and Claude Code |
| `POST /api/chat` | A chat endpoint using the Vercel AI SDK's `streamText` with `@ai-sdk/anthropic`. Claude calls the same tools directly, in the same process. |

## Tools

| Tool | Kind | Calls |
|---|---|---|
| `get-wishlist` | read | `GET /api/wishlist` |
| `get-wishlist-unpurchased` | read | `GET /api/wishlist`, then keeps unpurchased items only |
| `get-wishlist-item` | read | `GET /api/wishlist/:id` |
| `create-share-link` | read | `POST /api/wishlist/share-link`, returned as `APP_URL/shared-wishlist/<token>` |
| `add-wishlist-item` | write | `POST /api/wishlist` |
| `update-wishlist-item` | write | `PUT /api/wishlist/:id` |
| `delete-wishlist-item` | destructive | `DELETE /api/wishlist/:id`. Refuses purchased items unless called with `confirmPurchased: true`, matching the web UI. |
| `add-item-from-url` | write | URL scraper API `POST /scrape`, then `POST /api/wishlist`. Only offered when the scraper is configured. |
| `get-todos` | read | `GET /api/todos` (optional filters: due today or overdue, open only) |
| `add-todo` | write | `POST /api/todos` |
| `complete-todo` | write | `PUT /api/todos` |

Item images (`item_image`) are never returned to the model. `add-item-from-url` still saves the scraped image.

**Approval:**
- In `/api/chat`, write and destructive tools pause for the user's approval before running (AI SDK `toolApproval`). The client handles this. With `useChat`, call `addToolApprovalResponse({ id, approved })` and resend.
- Over MCP, tools carry `readOnlyHint` / `destructiveHint` annotations, and the client (e.g. Claude Desktop) decides when to ask.

**Adding a tool:** define it with `defineTool()` in `src/tools/` and list it in that file's export. Both MCP and chat pick it up. Set `kind` to `write` or `destructive` if it changes data.

## How the token is passed

Auth-REST-API issues **opaque session tokens**, not JWTs. You get one from `POST /api/auth/login`, and it is stored in the `sessions` table. Every request to this service sends it as:

```
Authorization: Bearer <session token>
```

- The token is checked by calling Auth-REST-API `GET /api/auth/me`. A successful check is remembered for `AUTH_CACHE_TTL_MS` (60s by default), so a token revoked by logout can keep working here for up to that long.
- Tools forward the token to Auth-REST-API, so they always act as the calling user.
- The token is never a tool argument, so the model never sees it.

Rate limits are per caller, in memory: `MCP_RATE_LIMIT_PER_MIN` (120) and `CHAT_RATE_LIMIT_PER_MIN` (20). Over the limit, the service returns 429 with `Retry-After`.

## Layout

```
src/tools/      tool definitions (one place for both MCP and chat)
src/mcp/        registers the tools with the MCP server
src/chat/       turns the tools into AI SDK tools, plus approval settings and the streamText call
src/lib/        Auth-REST-API client, scraper client, token check and cache, rate limiter
app/mcp/        MCP route
app/api/chat/   chat route
test/           node:test suite against a mock API and a mock scraper
```

## Setup

```bash
cp .env.example .env      # set ANTHROPIC_API_KEY, API_BASE_URL, APP_URL and the optional scraper vars
npm install
npm run dev               # http://localhost:3100
npm test                  # runs the MCP route in-process against mocks, no build needed
```

For `add-item-from-url`, `SCRAPER_JWT_SECRET` must be the secret the scraper API verifies with (Auth-FrontEnd's `JWT_SECRET`). `SCRAPER_CLIENT_ID` must be a client id the scraper accepts.

## Trying it

```bash
# 1. Get a session token from Auth-REST-API
curl -X POST http://localhost:3000/api/auth/login -H "content-type: application/json" \
  -d '{"email":"you@example.com","password":"..."}'

# 2. Inspect the MCP server: choose Streamable HTTP, URL http://localhost:3100/mcp,
#    and add the header Authorization: Bearer <token>
npx @modelcontextprotocol/inspector

# 3. Chat (AI SDK UI message format)
curl -N -X POST http://localhost:3100/api/chat \
  -H "content-type: application/json" -H "Authorization: Bearer <token>" \
  -d '{"messages":[{"id":"1","role":"user","parts":[{"type":"text","text":"What is still unpurchased on my wishlist?"}]}]}'
```

## Deploying (VPS, pm2)

```bash
npm ci && npm run build
pm2 start ecosystem.config.cjs     # app name: mcp-service, port 3100
```

Keep port 3100 bound to localhost, and don't add a public nginx route until it's needed. Anyone with a valid session token could use `/mcp`, and the rate limits are per process only.
