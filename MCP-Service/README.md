# MCP-Service

A Next.js service that exposes wishlist tools over MCP and has a chat endpoint where Claude uses those tools.

| Route | What it is |
|---|---|
| `POST/GET/DELETE /mcp` | MCP server (Streamable HTTP), built with Vercel's `mcp-handler` |
| `POST /api/chat` | Vercel AI SDK `streamText` with `@ai-sdk/anthropic`. Connects to `/mcp` as an MCP client. |

## Tools

| Tool | Returns |
|---|---|
| `get-wishlist` | All items on the signed-in user's wishlist |
| `get-wishlist-unpurchased` | Only the items with `purchased = false` |

Item images (`item_image`) are left out of tool results to keep the model's context small.

To add a tool, create a file in `src/mcp/tools/` and register it in `src/mcp/tools/index.ts`.

## How the token is passed

Auth-REST-API issues **opaque session tokens**, not JWTs. You get one from `POST /api/auth/login` and it is stored in the `sessions` table. Every request to this service sends that token as an HTTP header:

```
Authorization: Bearer <session token>
```

- **`/mcp`**: `withMcpAuth` reads the header and validates the token by calling Auth-REST-API `GET /api/auth/me`. It rejects missing or invalid tokens with `401`. Tool handlers read the verified token from `ctx.http.authInfo.token` and forward it to `GET /api/wishlist`.
- **`/api/chat`**: forwards the same header to its MCP client connection, so the tools run as the calling user.

The token is never a tool argument, so the model never sees it.

## Setup

```bash
cp .env.example .env      # set ANTHROPIC_API_KEY and API_BASE_URL
npm install
npm run dev               # http://localhost:3100
```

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

On the VPS, set `API_BASE_URL` to the local address of Auth-REST-API.
