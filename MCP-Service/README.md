# MCP-Service

A Next.js service that gives AI models access to a user's wishlist and todos. It has two routes.

| Route | What it is |
|---|---|
| `POST/GET/DELETE /mcp` | MCP server (Streamable HTTP), built with Vercel's `mcp-handler`, for MCP clients such as Claude Desktop and Claude Code |
| `POST /api/chat` | A chat endpoint using the Vercel AI SDK's `streamText` with `@ai-sdk/anthropic`. Claude calls the same tools directly, in the same process. |

## Tools

| Tool | Kind | Sign-in | Calls |
|---|---|---|---|
| `get-wishlist` | read | **none**, takes `email` or `shareLink` | `GET /api/wishlist/public/by-email` or `/public/by-token` |
| `get-wishlist-unpurchased` | read | **none**, takes `email` or `shareLink` | same, then keeps unpurchased items only |
| `get-wishlist-item` | read | **none**, takes `email` or `shareLink`, plus `itemId` | same, then picks the item |
| `mark-wishlist-item-purchased` | write | **none**, takes `email` or `shareLink`, plus `itemId` and `purchased` (default `true`) | `PATCH /api/wishlist/public/purchased` or `/public/by-token/purchased` |
| `get-todos` | read | token | `GET /api/todos` (optional filters: due today or overdue, open only) |
| `create-share-link` | read | token | `POST /api/wishlist/share-link`, returned as `APP_URL/shared-wishlist/<token>` |
| `add-wishlist-item` | write | token | `POST /api/wishlist` |
| `update-wishlist-item` | write | token | `PUT /api/wishlist/:id` |
| `delete-wishlist-item` | destructive | token | `DELETE /api/wishlist/:id`. Refuses purchased items unless called with `confirmPurchased: true`, matching the web UI. |
| `add-item-from-url` | write | token | URL scraper API `POST /scrape`, then `POST /api/wishlist`. Only offered when the scraper is configured. |
| `add-todo` | write | token | `POST /api/todos` |
| `update-todo` | write | token | `PUT /api/todos` (name, description, category, due date; `dueDate: null` clears it) |
| `complete-todo` | write | token | `PUT /api/todos` |
| `delete-todo` | destructive | token | `DELETE /api/todos/:id` |

The four public tools do exactly what the app's public and shared wishlist pages let anyone do. Three of them read a wishlist; `mark-wishlist-item-purchased` lets a gift-giver mark an item as bought (or undo it) so others don't buy it too. They never send a token. In chat, marking an item still asks the user for approval first, like every other change.
- **`shareLink`** takes the full link the app or `create-share-link` gives out (`https://…/shared-wishlist/<token>`), or just the token. Share links can't be guessed, so prefer them over email when sharing with someone.
- **`email`** works for anyone's wishlist, as the app's public page does.

Todos are private, so `get-todos` stays behind sign-in.

Item images (`item_image`) are never returned to the model. `add-item-from-url` still saves the scraped image.

**Approval:**
- In `/api/chat`, write and destructive tools pause for the user's approval before running (AI SDK `toolApproval`). The client handles this. With `useChat`, call `addToolApprovalResponse({ id, approved })` and resend.
- Over MCP, tools carry `readOnlyHint` / `destructiveHint` annotations, and the client (e.g. Claude Desktop) decides when to ask.

**Adding a tool:** define it with `defineTool()` in `src/tools/` and list it in that file's export. Both MCP and chat pick it up. Set `kind` to `write` or `destructive` if it changes data. Set `auth: "public"` only for what Auth-REST-API already allows without a login; everything else is `auth: "user"`.

## How the token is passed

Sign-in is optional on `/mcp`, so any MCP client can connect with just the URL:
- **No `Authorization` header:** the request runs anonymously. The tool list shows only the four public wishlist tools (the three reads and `mark-wishlist-item-purchased`), so clients aren't offered tools they can't use. Calling any other tool by name fails.
- **A valid token:** every tool works.
- **A token that is invalid, expired or revoked:** 401, so the client learns its token is bad.

`/api/chat` always requires sign-in. It tells the model the user's own email so it can use the public wishlist tools on their list.

To sign in, a request sends a token as:

```
Authorization: Bearer <token>
```

Two kinds of token work:

| Token | Where it comes from | Lifetime | Use it for |
|---|---|---|---|
| **Personal access token** (`tw_pat_…`) | The app's **Access Tokens** page (profile menu) | 7, 30, 90 or 365 days, or never; revocable | MCP clients: Claude Desktop, Claude Code, anything you configure once |
| Session token | `POST /api/auth/login` | 24 hours (`SESSION_EXPIRY_HOURS`) | `/api/chat` from the web app, quick tests |

Personal access tokens only reach wishlist, todo and `/me` data. Auth-REST-API refuses them (403) on account routes: tokens, sessions, password, admin. Changing or resetting the password revokes all of them.

- The token is checked by calling Auth-REST-API `GET /api/auth/me`. A successful check is remembered for `AUTH_CACHE_TTL_MS` (60s by default), but tools forward the token to Auth-REST-API on every call, so a revoked token stops reaching data immediately.
- Tools act as the token's user.
- The token is never a tool argument, so the model never sees it.

### Connecting a client with a personal access token

Create a token on the app's Access Tokens page. Right after you create it, the page shows a ready-made Claude Desktop config and Claude Code command with the token filled in. Then:

- **Claude Code:**

  ```bash
  claude mcp add --transport http wishlist https://<mcp-host>/mcp --header "Authorization: Bearer tw_pat_..."
  ```

- **Claude Desktop:** see [Connecting Claude Desktop](#connecting-claude-desktop) below.

- **Other clients that only launch local (stdio) servers** use [`mcp-remote`](https://www.npmjs.com/package/mcp-remote) as a bridge, configured as in [Option B](#option-b-config-file-and-mcp-remote) below.

- **Clients that only take a URL** (no headers) connect anonymously and get the four public tools.

## Connecting Claude Desktop

Claude Desktop can reach MCP-Service in two ways:

| | Option A: custom connector | Option B: config file and `mcp-remote` |
|---|---|---|
| Set up in | Settings → Connectors | `claude_desktop_config.json` |
| Who connects to MCP-Service | Anthropic's servers | Your computer, through `mcp-remote` |
| Address needed | Public HTTPS only ([DEPLOYMENT.md section 6](DEPLOYMENT.md#6-making-it-reachable-from-outside-optional)) | Public HTTPS, or `http://localhost:3100/mcp` through an SSH tunnel |
| Needs Node.js on your computer | No | Yes, 18 or newer |
| Sign-in | A request header (beta in Claude Desktop) | A header set in the config file |

**Use Option B while the service is only on the VPS's localhost**, which is how it's deployed by default. Option A needs the public route first.

Both need a **personal access token** for anything beyond the four public tools. Create one in the app: profile menu → **Access Tokens**, named for this computer (e.g. "Claude Desktop on my laptop"). Copy it when it's shown; it isn't shown again.

### Option A: custom connector

1. Make MCP-Service reachable at a public HTTPS address ([DEPLOYMENT.md section 6](DEPLOYMENT.md#6-making-it-reachable-from-outside-optional)), e.g. `https://mcp.your-domain/mcp`.
2. In Claude Desktop, open **Settings → Connectors → Add custom connector**. Give it a name (e.g. "Wishlist") and that URL.
3. Under **Request headers**, add `Authorization` with the value `Bearer tw_pat_…`. Include the word `Bearer` and the space. Leave the headers out to connect anonymously, with the four public tools only.
4. Save it. Then, in a chat, turn the connector on from the tools menu.

Notes:
- **Request headers are a beta feature.** Anthropic reviews custom header names before Claude sends them, and some Claude Desktop versions or organisation-managed setups don't show the section. If it's missing, use Option B.
- **Anonymous connectors share one rate limit.** Requests come from Anthropic's servers, so every anonymous connector shares the per-IP limit (`MCP_ANON_RATE_LIMIT_PER_MIN`). With a token, each user has their own per-token limit.

### Option B: config file and `mcp-remote`

`mcp-remote` runs on your computer, started by Claude Desktop through `npx`. It turns Claude Desktop's local connection into HTTP requests to MCP-Service, adding the `Authorization` header.

**1. Check Node.js** (18 or newer) in a terminal: `node -v`. Claude Desktop uses the system's Node, so install it from nodejs.org if the command isn't found.

**2. Make the service reachable from your computer.** Either:
- **Public route:** use `https://mcp.your-domain/mcp`.
- **SSH tunnel:** keep this running in a terminal while you use Claude Desktop, and use `http://localhost:3100/mcp`.

  ```bash
  ssh -N -L 3100:127.0.0.1:3100 <user>@<vps>
  ```
- **MCP-Service running on this computer** (`npm run dev` or `npm start` in `MCP-Service`): no tunnel is needed, because it's already at `http://localhost:3100/mcp`.

**3. Open the config file:** in Claude Desktop, **Settings → Developer → Edit Config**. It opens or creates `claude_desktop_config.json`:
- **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`. Microsoft Store installs read a copy under `%LOCALAPPDATA%\Packages\Claude_…\LocalCache\Roaming\Claude\` instead. If your edits have no effect, edit that one.

**4. Add the server** inside `mcpServers`. Keep any servers already there, separated by commas. The app's Access Tokens page shows this entry with your new token filled in (choose **Claude Desktop** there). With a token:

```json
{
  "mcpServers": {
    "wishlist": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:3100/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer tw_pat_..." }
    }
  }
}
```

- **The header is written without a space** after `Authorization:` on purpose: Claude Desktop on Windows doesn't escape spaces in arguments. The space belongs in `AUTH_HEADER`'s value (`Bearer tw_pat_…`).
- **The token sits in this file,** so treat the file as a secret. Revoke the token on the Access Tokens page if the computer is lost.
- **Anonymously,** with the public tools only: drop `--header`, its value and `env`.
- **For the public route,** replace the URL with `https://mcp.your-domain/mcp`.
- **If the config copied from the Access Tokens page contains `<mcp-url>`,** replace it with the address from step 2, e.g. `http://localhost:3100/mcp`. The page fills in the real address only when `MCP_PUBLIC_URL` is set in the frontend's `.env`.

**5. Quit and restart Claude Desktop** completely: on Windows, quit from the tray icon too. It only reads the file at start-up.

### Check it works

- **The tools menu** in a chat lists the "wishlist" server's tools: **14** with a token (13 if the scraper isn't configured), **4** without.
- **Try:**
  - "What's on owner@example.com's wishlist?"
  - "Which of my todos are due today or overdue?"
  - "Add 'Buy batteries' to my todos under Errands."
- **Approvals:** Claude Desktop asks before running tools you haven't allowed yet. Tools marked destructive, like `delete-wishlist-item` and `delete-todo`, are labelled as such.
- **On the server,** `pm2 logs mcp-service` shows a `[tool] … user=<your id>` line for each call. With no token, it shows `user=anonymous`.

### When it doesn't work

| Symptom | Likely cause | Fix |
|---|---|---|
| The server doesn't appear at all | The config file has a JSON error, or Claude Desktop wasn't fully restarted | Check the commas and braces, then quit from the tray (Windows) or menu (macOS) and restart. On a Store install, check you edited the file under `%LOCALAPPDATA%\Packages\…`. |
| "spawn npx ENOENT", or the server fails at once | Node.js isn't installed, or isn't on the system path Claude Desktop sees | Install Node.js 18+ from nodejs.org and restart Claude Desktop. |
| Only 4 tools, or "needs sign-in" | No token reached the server | Check the `--header` and `env` lines. For Option A, check the request header was saved. |
| Errors mentioning 401 | The token is wrong, expired or revoked, or the password was changed | Create a new token and update the config or connector. |
| Connection refused or timeouts | The SSH tunnel isn't running, or the public route isn't set up | Start the tunnel, or check the URL in a browser. |
| 429 "Too many requests" | Over a rate limit | Wait a minute. For anonymous connectors (Option A) the limit is shared. |

**Logs:**
- **Claude Desktop** writes `mcp.log` (connections) and `mcp-server-wishlist.log` (output from `mcp-remote`) to:
  - macOS: `~/Library/Logs/Claude/`
  - Windows: `%APPDATA%\Claude\logs\`
- **More detail from `mcp-remote`:** add `"--debug"` to `args`.
- **Server side:** `pm2 logs mcp-service` on the VPS.

### Rate limits

Limits are kept in memory, per minute. Over a limit, the service returns 429 with `Retry-After`. `/mcp` checks three in order:

| Limit | Applies to | Default | Setting |
|---|---|---|---|
| Per IP | Every `/mcp` request | 300 | `MCP_IP_RATE_LIMIT_PER_MIN` |
| Anonymous | Requests with no token, per IP | 30 | `MCP_ANON_RATE_LIMIT_PER_MIN` |
| Signed in | Requests with a token, per token | 120 | `MCP_RATE_LIMIT_PER_MIN` |

- **Why the anonymous limit is stricter:** the public tools can look up any wishlist, or mark its items purchased, by email, so scanning and misuse are kept slow.
- **Why there is a per-IP ceiling:** it stops a client from rotating made-up tokens to dodge the per-token limit. Each made-up token would otherwise cost an Auth-REST-API lookup.
- **Chat:** `/api/chat` has its own limit, `CHAT_RATE_LIMIT_PER_MIN` (20 per token).
- **IP addresses** come from `X-Forwarded-For`, so behind nginx set it from `$remote_addr` (see DEPLOYMENT.md). Locally, without a proxy, all anonymous callers share one bucket.

### Tool-call log

Every tool call writes one line to stdout (`pm2 logs mcp-service`):

```
[tool] get-todos via=mcp user=4f1c0b2e-… ok ms=42
[tool] get-wishlist via=mcp user=anonymous error="No wishlist found for <email>." ms=18
```

- **What a line records:** the tool, the route (`mcp` or `chat`), the user id (or `anonymous`), the outcome and the time taken.
- **What it never records:** tool arguments. Email addresses in error messages are masked.
- **Turning it off:** set `LOG_TOOL_CALLS=false`.

## Layout

```
src/tools/      tool definitions (one place for both MCP and chat)
src/mcp/        registers the tools with the MCP server
src/chat/       turns the tools into AI SDK tools, plus approval settings and the streamText call
src/lib/        Auth-REST-API client, scraper client, token check and cache, rate limits, tool-call log
src/smoke.ts    smoke-test checks for a running service (npm run smoke)
scripts/        smoke.mts: the command-line runner for src/smoke.ts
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
npm run smoke                # checks a running service against the real API (see below)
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

## Smoke test against a real deployment

`npm run smoke` connects to a running MCP-Service as a real MCP client and checks it against the real Auth-REST-API:
- **Anonymous access:** only the public tools are listed, a public lookup works, and a made-up token gets a 401.
- **Signed in:** the protected tools are listed, `get-todos` works, and a share link from `create-share-link` works for a public lookup.
- **Writes (only with `SMOKE_WRITE=1`):** adds a todo, updates it, then deletes it again. It also flips the first wishlist item's purchased flag through the share link and sets it back.

```bash
SMOKE_MCP_URL=http://127.0.0.1:3100/mcp SMOKE_EMAIL=you@example.com SMOKE_TOKEN=tw_pat_... SMOKE_WRITE=1 npm run smoke
```

Every setting is optional; checks that need a missing one are skipped. It exits with code 1 if any check fails. `npm test` also runs the same checks against the in-process test server.

## Deploying (VPS, pm2)

Full steps, checks, rollback, the optional nginx route and troubleshooting: [DEPLOYMENT.md](DEPLOYMENT.md). In short:

```bash
# Create .env.local on the server first (it is not in git); set API_BASE_URL to Auth-REST-API's local address
npm ci && npm run build
pm2 start ecosystem.config.cjs     # app name: mcp-service, port 3100
```

pm2 binds port 3100 to localhost. To use `/mcp` from a hosted chat client you will need a public HTTPS route (nginx). Before adding one, note that anyone can then read any wishlist by email through it (as they already can through the app's public page), and the rate limits are per process only.
