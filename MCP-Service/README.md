# MCP-Service

A Next.js service that gives AI models access to a user's wishlist and todos. It has two routes.

| Route | What it is |
|---|---|
| `POST/GET/DELETE /mcp` | MCP server (Streamable HTTP), built with Vercel's `mcp-handler`, for MCP clients such as Claude Desktop and Claude Code |
| `POST /api/chat` | A chat endpoint using the Vercel AI SDK's `streamText` with `@ai-sdk/anthropic`. Claude calls the same tools directly, in the same process. |

## Tools

| Tool | Kind | Sign-in | Calls |
|---|---|---|---|
| `get-wishlist` | read | **none**, takes `email` | `GET /api/wishlist/public/by-email` |
| `get-wishlist-unpurchased` | read | **none**, takes `email` | same, then keeps unpurchased items only |
| `get-wishlist-item` | read | **none**, takes `email` + `itemId` | same, then picks the item |
| `get-todos` | read | token | `GET /api/todos` (optional filters: due today or overdue, open only) |
| `create-share-link` | read | token | `POST /api/wishlist/share-link`, returned as `APP_URL/shared-wishlist/<token>` |
| `add-wishlist-item` | write | token | `POST /api/wishlist` |
| `update-wishlist-item` | write | token | `PUT /api/wishlist/:id` |
| `delete-wishlist-item` | destructive | token | `DELETE /api/wishlist/:id`. Refuses purchased items unless called with `confirmPurchased: true`, matching the web UI. |
| `add-item-from-url` | write | token | URL scraper API `POST /scrape`, then `POST /api/wishlist`. Only offered when the scraper is configured. |
| `add-todo` | write | token | `POST /api/todos` |
| `complete-todo` | write | token | `PUT /api/todos` |

The three public tools read the same data as the app's public wishlist page, which Auth-REST-API already serves to anyone with an email. They never send a token. Todos are private, so `get-todos` stays behind sign-in.

Item images (`item_image`) are never returned to the model. `add-item-from-url` still saves the scraped image.

**Approval:**
- In `/api/chat`, write and destructive tools pause for the user's approval before running (AI SDK `toolApproval`). The client handles this. With `useChat`, call `addToolApprovalResponse({ id, approved })` and resend.
- Over MCP, tools carry `readOnlyHint` / `destructiveHint` annotations, and the client (e.g. Claude Desktop) decides when to ask.

**Adding a tool:** define it with `defineTool()` in `src/tools/` and list it in that file's export. Both MCP and chat pick it up. Set `kind` to `write` or `destructive` if it changes data. Set `auth: "public"` only for data Auth-REST-API already serves without a login; everything else is `auth: "user"`.

## How the token is passed

Sign-in is optional on `/mcp`, so any MCP client can connect with just the URL:
- **No `Authorization` header:** the request runs anonymously. Only the three public wishlist tools work; every other tool answers that it needs sign-in.
- **A valid token:** every tool works.
- **A token that is invalid or expired:** 401, so the client learns its session is bad.

`/api/chat` always requires sign-in. It tells the model the user's own email so it can use the public wishlist tools on their list.

Auth-REST-API issues **opaque session tokens**, not JWTs. You get one from `POST /api/auth/login`, and it is stored in the `sessions` table. To sign in, a request sends it as:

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
cp .env.example .env.local   # set ANTHROPIC_API_KEY, API_BASE_URL, APP_URL and the optional scraper vars
npm install
npm run dev                  # http://localhost:3100
npm test                     # runs the MCP route in-process against mocks, no build needed
```

Put real values only in `.env.local`. Next.js loads it automatically, and git ignores it (`.env.*` in `.gitignore`). `.env.example` is committed, so it keeps placeholders only.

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

Full steps, checks, rollback, the optional nginx route and troubleshooting: [DEPLOYMENT.md](DEPLOYMENT.md). In short:

```bash
# Create .env.local on the server first (it is not in git); set API_BASE_URL to Auth-REST-API's local address
npm ci && npm run build
pm2 start ecosystem.config.cjs     # app name: mcp-service, port 3100
```

pm2 binds port 3100 to localhost. To use `/mcp` from a hosted chat client you will need a public HTTPS route (nginx). Before adding one, note that anyone can then read any wishlist by email through it (as they already can through the app's public page), and the rate limits are per process only.
