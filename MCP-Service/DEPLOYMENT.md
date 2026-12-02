# Deploying MCP-Service to the VPS

MCP-Service runs on the same VPS as Auth-FrontEnd and Auth-REST-API. pm2 runs it as its own process, `mcp-service`, on `127.0.0.1:3100`. It talks to Auth-REST-API over localhost and stores no data of its own, so deploying MCP-Service on its own never touches the database or the other two apps. Some releases also change Auth-REST-API and the frontend; those follow [Releases that change Auth-REST-API or the frontend](#releases-that-change-auth-rest-api-or-the-frontend).

Sections:
1. [Before you start](#1-before-you-start)
2. [First deploy](#2-first-deploy)
3. [Check it works](#3-check-it-works)
4. [Deploying updates](#4-deploying-updates)
   - [Releases that change Auth-REST-API or the frontend](#releases-that-change-auth-rest-api-or-the-frontend)
   - [Release history](#release-history)
   - [Bringing the VPS up to date](#bringing-the-vps-up-to-date)
5. [Rolling back](#5-rolling-back)
6. [Making it reachable from outside (optional)](#6-making-it-reachable-from-outside-optional)
7. [Troubleshooting](#7-troubleshooting)

---

## 1. Before you start

You need:

- **SSH access** to the VPS, with the repo already cloned there (the same clone Auth-FrontEnd and Auth-REST-API run from).
- **Node.js 20.19 or newer**: `node -v`.
- **pm2**: `pm2 -v`.
- **Auth-REST-API running on the VPS.** Note its local port (`PORT` in its `.env`, default 3000). Check with `curl -s http://127.0.0.1:<port>/health`.
- **Personal access tokens available** (recommended): Auth-REST-API and the frontend on the access tokens release or later, with `npm run db:init` run. Check: the app's profile menu has **Access Tokens**. Without it, MCP-Service still works, but signed-in tools need a 24-hour session token.
- **Port 3100 free**: `ss -ltnp | grep 3100` should print nothing.
- **Your settings**, ready to paste (see the table below). At minimum: an Anthropic API key, if you want `/api/chat`.

### Settings (`.env.local`)

All settings live in `MCP-Service/.env.local` on the VPS. Git ignores this file, so each machine has its own copy, and it is never pulled or overwritten by `git pull`. Next.js loads it automatically at start-up.

| Variable | Required | Value on the VPS |
|---|---|---|
| `API_BASE_URL` | Yes | Auth-REST-API's local address, e.g. `http://127.0.0.1:3000`. No trailing slash. |
| `APP_URL` | For share links | The frontend's public URL, e.g. `https://your-domain`. Used to build `/shared-wishlist/<token>` links. |
| `ANTHROPIC_API_KEY` | For `/api/chat` | Your Anthropic API key. Without it, `/mcp` still works but chat requests fail. |
| `ANTHROPIC_MODEL` | No | Defaults to `claude-opus-5-5`. |
| `URL_SCRAPER_API_URL` | For `add-item-from-url` | The URL scraper service's address. |
| `SCRAPER_JWT_SECRET` | For `add-item-from-url` | The secret the scraper verifies tokens with (the same value as Auth-FrontEnd's `JWT_SECRET`). |
| `SCRAPER_CLIENT_ID` | For `add-item-from-url` | A client id the scraper accepts. |
| `AUTH_CACHE_TTL_MS` | No | How long a checked token (session or access token) is remembered. Default `60000` (60s); `0` turns it off. |
| `MCP_RATE_LIMIT_PER_MIN` | No | `/mcp` requests per minute per token, for signed-in callers. Default `120`. |
| `MCP_ANON_RATE_LIMIT_PER_MIN` | No | `/mcp` requests per minute per IP, for anonymous callers. Default `30`. |
| `MCP_IP_RATE_LIMIT_PER_MIN` | No | Ceiling on every `/mcp` request, per IP. Default `300`. |
| `CHAT_RATE_LIMIT_PER_MIN` | No | `/api/chat` requests per minute per token. Default `20`. |
| `LOG_TOOL_CALLS` | No | One log line per tool call (`[tool] …`). Default on; `false` turns it off. |

`add-item-from-url` only appears in the tool list when all three scraper variables are set. Leave them empty to turn it off.

Never put real values in `.env.example`. It is committed to git.

---

## 2. First deploy

Run these on the VPS.

**1. Get the code.**

```bash
cd <repo root>            # the folder that holds Auth-FrontEnd, Auth-REST-API and MCP-Service
git checkout main
git pull
cd MCP-Service
```

**2. Create `.env.local`** from the template, then fill in the values from the table above.

```bash
cp .env.example .env.local
nano .env.local
chmod 600 .env.local      # only your user can read the secrets
```

**3. Install and build.**

```bash
npm ci
npm run build
```

Use `npm ci`, not `npm install`. It installs exactly what `package-lock.json` lists. The build should end with a route list that includes `/mcp` and `/api/chat`.

**4. Start it under pm2.**

```bash
pm2 start ecosystem.config.cjs
pm2 save                  # remember it, so it restarts after a reboot
```

`ecosystem.config.cjs` runs `next start -p 3100 -H 127.0.0.1` with the app name `mcp-service`. If `pm2 startup` has never been run on this VPS, run it once and follow what it prints; that is what brings pm2's saved apps back after a reboot.

Run one instance only. Don't use pm2 cluster mode (`-i`). The rate limits and the token cache live in memory, so several instances would each keep their own.

**5. Check it.** Run the smoke test and the other checks in [Check it works](#3-check-it-works).

---

## 3. Check it works

**It is running:**

```bash
pm2 status mcp-service                  # status should be "online"
pm2 logs mcp-service --lines 30         # look for "Ready" and no errors; each tool call adds a "[tool] …" line
curl -i -X POST http://127.0.0.1:3100/mcp
```

Any HTTP response from `curl` means the service is up. `Connection refused` means it isn't.

**The tools work, using the MCP Inspector from your own machine.** The service only listens on localhost, so open an SSH tunnel first:

```bash
# On your machine, in one terminal: forward local port 3100 to the VPS's 3100
ssh -L 3100:127.0.0.1:3100 <user>@<vps>

# In a second terminal on your machine:
npx @modelcontextprotocol/inspector
```

In the Inspector, choose **Streamable HTTP** with URL `http://localhost:3100/mcp`.

1. **Without any header:** List Tools should show only the 4 public tools: `get-wishlist`, `get-wishlist-item`, `get-wishlist-unpurchased` and `mark-wishlist-item-purchased`. `get-wishlist` with your `email` should return your list. So should `get-wishlist` with a `shareLink` from the wishlist page's Create Link button.
2. **With a personal access token:** in the app, open the profile menu, then **Access Tokens**, and create one (e.g. "VPS check", 7 days). Add the header `Authorization: Bearer tw_pat_…`. List Tools should now show all 14 tools (13 if the scraper variables aren't set), and `get-todos` should return your todos. Revoke the token afterwards if it was only for this check.
3. **A real client** (optional), still through the tunnel. In Claude Code:

   ```bash
   claude mcp add --transport http wishlist http://localhost:3100/mcp --header "Authorization: Bearer tw_pat_..."
   ```

   Then ask it "what's on my wishlist?". Remove it again with `claude mcp remove wishlist`.

   For **Claude Desktop**, use Option B in the README's [Connecting Claude Desktop](README.md#connecting-claude-desktop) with `http://localhost:3100/mcp`, while this tunnel is open.

A session token (from a login request, or your browser's storage for the app) also works in place of an access token, but expires after 24 hours (Auth-REST-API's `SESSION_EXPIRY_HOURS`).

**The quickest full check: the smoke test**, on the VPS. It runs the checks above (anonymous, signed-in and, with `SMOKE_WRITE=1`, a todo it creates and deletes again, plus a purchased flag it flips through the share link and restores) and prints one line per check:

```bash
cd <repo root>/MCP-Service
SMOKE_EMAIL=you@example.com SMOKE_TOKEN=tw_pat_... SMOKE_WRITE=1 npm run smoke
```

It ends with `PASSED` or `FAILED` and exits with code 1 on any failure. It defaults to `http://127.0.0.1:3100/mcp`; set `SMOKE_MCP_URL` for another address. Use a short-lived access token, and revoke it afterwards if you made it just for this.

**Chat works** (only if `ANTHROPIC_API_KEY` is set), from the VPS, with an access token or a session token:

```bash
curl -N -X POST http://127.0.0.1:3100/api/chat \
  -H "content-type: application/json" -H "Authorization: Bearer <token>" \
  -d '{"messages":[{"id":"1","role":"user","parts":[{"type":"text","text":"What is still unpurchased on my wishlist?"}]}]}'
```

You should see a stream of events ending with Claude's answer.

---

## 4. Deploying updates

```bash
cd <repo root> && git pull
cd MCP-Service
npm ci
npm run build
pm2 restart mcp-service
```

Then confirm the new build is the one running. A rebuild that didn't take effect has caused confusing failures on this VPS before.

```bash
git log --oneline -1                    # the commit you expect
cat .next/BUILD_ID; ls -l .next/BUILD_ID   # timestamp should be from the build you just ran
pm2 logs mcp-service --lines 20
```

Then run the smoke test (see [Check it works](#3-check-it-works)). It ends with `PASSED` when the deploy is good.

If you changed `.env.local`, restart for the change to apply: `pm2 restart mcp-service`. A rebuild isn't needed.

Deploying MCP-Service on its own doesn't require restarting `smashing` (the frontend) or Auth-REST-API. If a release also changes those, follow the next section.

---

### Releases that change Auth-REST-API or the frontend

Some releases touch all three apps. The access tokens release (PR #11, December 2026) was one: it added an `access_tokens` table to Auth-REST-API's database and an Access Tokens page to the frontend.

**How to tell whether a release needs this:** see what changed since the commit the VPS is running.

```bash
cd <repo root>
git fetch
git diff --stat HEAD origin/main -- Auth-REST-API Auth-FrontEnd MCP-Service
git diff HEAD origin/main -- Auth-REST-API/prisma/schema.prisma   # any output = a database change: db:init needed
```

[Release history](#release-history) below lists which merged releases need this path.

Deploy in this order: **API, then frontend, then MCP-Service.** Then each app only ever talks to a version of the API that already has what it needs.

**1. Back up the database.** Auth-REST-API's SQLite file is `DB_PATH` in its `.env` (default `data/auth.db`); use that path below if it differs.

Use SQLite's own backup, which is safe while the API is running, not `cp`. SQLite keeps recent changes in `auth.db-wal` until it folds them into the main file, so a copied `auth.db` alone can be missing data or be inconsistent. The command uses `better-sqlite3`, which Auth-REST-API already installs, so nothing else is needed. It prints `integrity: ok` when the backup is good.

```bash
cd <repo root>/Auth-REST-API
grep -E '^DB_PATH=' .env                 # which file is the database
mkdir -p data/backup
node -e 'const D=require("better-sqlite3");const [src,dst]=process.argv.slice(1);const db=new D(src,{readonly:true});db.backup(dst).then(()=>{db.close();const b=new D(dst,{readonly:true});console.log("backup:",dst,"integrity:",b.pragma("integrity_check",{simple:true}));b.close()}).catch(e=>{console.error("BACKUP FAILED:",e.message);process.exit(1)})'   data/auth.db "data/backup/auth.backup-$(date +%Y-%m-%dT%H-%M-%S).db"
```

Note the backup's file name; step 2 and the undo use it.

**2. Update the API and its database.**

```bash
git pull
npm ci                     # also runs prisma generate and the TypeScript build
npm run db:init            # prisma db push: adds new tables or columns to the database in .env
pm2 restart <api process>  # whatever pm2 calls Auth-REST-API on this VPS
curl -s http://127.0.0.1:<api port>/health
```

`db:init` only adds what the schema has and the database lacks. For the access tokens release, that is one new table, and existing data is untouched. If `prisma db push` ever warns that a change **would lose data**, stop and don't confirm. Nothing has changed yet, so there is nothing to restore.

Then check the change took, before going further. This lists every table with its row count, for the live database and the backup side by side. The new table should be there, and every row count should match the backup.

```bash
node -e 'const D=require("better-sqlite3");for(const f of process.argv.slice(1)){const db=new D(f,{readonly:true});const t=db.prepare("select name from sqlite_master where type=? and name not like ? order by name").all("table","sqlite_%");console.log(f+": "+t.map(({name})=>name+"="+db.prepare(`select count(*) n from "${name}"`).get().n).join("  "));db.close()}'   data/auth.db data/backup/<the backup from step 1>
```

For the access tokens release, `access_tokens=0` appears in the live database's line and not in the backup's.

**3. Update the frontend.** Its usual deploy: `npm ci`, `npm run build`, `pm2 restart smashing`, then hard-refresh open tabs. Optionally, add `MCP_PUBLIC_URL=https://<mcp-host>/mcp` to the frontend's `.env`. The Access Tokens page then fills that address into the ready-made Claude Desktop config and Claude Code command it shows after a token is created. Without it, they show a `<mcp-url>` placeholder.

**4. Update MCP-Service** as in the steps above.

**5. Check the release.** For the access tokens release:

```bash
# The new page loads (sign in first): open https://<your-domain>/access-tokens and create a token
# The API accepts it on data routes...
curl -s -H "Authorization: Bearer tw_pat_..." http://127.0.0.1:<api port>/api/auth/me
# ...and refuses it on account routes (expect 403 and "SESSION_REQUIRED")
curl -s -H "Authorization: Bearer tw_pat_..." http://127.0.0.1:<api port>/api/auth/sessions
```

Then run the smoke test from [Check it works](#3-check-it-works) for MCP-Service.

**To undo** the access tokens release, restore the backup:
1. Stop the API (`pm2 stop <api process>`).
2. Copy the backup over the database file.
3. **Delete `auth.db-wal` and `auth.db-shm`** next to it, if they exist. They belong to the file you replaced, and SQLite would try to apply them to the restored one.
4. Roll each app back to the previous commit, then start the API.

Leaving the extra table in place instead is also harmless; older code ignores it.

**On a developer machine,** a pulled schema change needs the same backup, `db:init` and check against your local `data/auth.db`. See "Updating your database after a schema change" in the Auth-REST-API README. `data/test.db` needs nothing, because `npm test` updates it on every run.

---

### Release history

Every merged pull request in the repository, oldest first, and what deploying it needs. When deploying several at once, do all their steps, in the multi-app order: **API, then frontend, then MCP-Service**.

| PR | Merged | Merge commit | Release | Apps changed | Database change | Deploy steps | Settings |
|---|---|---|---|---|---|---|---|
| #1 | 2026-10-20 | `f0cbfdb` | Extract item name, price and image from a product URL | Frontend | No | Frontend deploy | none |
| #2 | 2026-10-20 | `6f6387a` | Fetch bot-blocked product pages through ScraperAPI | Frontend | No | Frontend deploy | Optional: `SCRAPER_API_KEY` in the frontend's `.env` |
| #3 | 2026-10-20 | `d5e71c8` | Re-fetch region-restricted pages as a US visitor; `[extract]` log line | Frontend | No | Frontend deploy | none |
| #4 | 2026-10-20 | `71aa54e` | Treat tiny pages without product images as bot-check pages | Frontend | No | Frontend deploy | none |
| #5 | 2026-10-20 | `d9832e3` | Auth-REST-API converted to TypeScript; admin route tests | Auth-REST-API | No | API deploy. `npm ci` now also builds the API. Maintenance scripts moved: a cron job running `node scripts/db-cleanup.js` must become `node dist/scripts/db-cleanup.js` | none |
| #6 | 2026-11-05 | `08ac909` | Product extraction through the external URL scraper API | Frontend | No | Frontend deploy | Optional, frontend `.env`: `USE_EXTERNAL_SCRAPER_API=true`, `URL_SCRAPER_API_URL`, `CLIENT_ID`, `JWT_SECRET`. Without them, extraction runs in the frontend as before |
| #7 | 2026-11-11 | `09de095` | Show item description in the wishlist | Frontend | No | Frontend deploy | none |
| #8 | 2026-11-25 | `a707ef1` | Show item description in the shared wishlist | Frontend | No | Frontend deploy | none |
| #9 | 2026-12-02 | `ad0467c` | MCP-Service: MCP server with wishlist tools, `/api/chat` | MCP-Service | No | [First deploy](#2-first-deploy) | All of MCP-Service's `.env.local` |
| #10 | 2026-12-02 | `c7b2918` | MCP-Service deployment guide | none (docs) | No | Nothing to deploy | none |
| #11 | 2026-12-02 | `a44e176` | Personal access tokens, share-link lookups, `update-todo` and `delete-todo` | Auth-REST-API, frontend, MCP-Service | **Yes:** `access_tokens` table | [Multi-app release](#releases-that-change-auth-rest-api-or-the-frontend), with backup and `npm run db:init` | Optional: `MCP_PUBLIC_URL` in the frontend's `.env` |
| #12 | 2026-12-02 | `c410c68` | Deployment guide for access tokens | none (docs) | No | Nothing to deploy | none |
| #13 | 2026-12-02 | `1e8a7ec` | Anonymous callers see only public tools, stricter anonymous limits, tool-call log, `npm run smoke` | MCP-Service | No | [Deploying updates](#4-deploying-updates) | Optional, with defaults: `MCP_ANON_RATE_LIMIT_PER_MIN`, `MCP_IP_RATE_LIMIT_PER_MIN`, `LOG_TOOL_CALLS` |
| #14 | 2026-12-02 | `ee2f7ab` | Deployment guide: release history and VPS catch-up path | none (docs) | No | Nothing to deploy | none |
| #15 | 2026-12-02 | `edd5daf` | `mark-wishlist-item-purchased` for gift-givers; safe database backup and restore steps in the docs | MCP-Service (code); docs for Auth-REST-API | No | [Deploying updates](#4-deploying-updates) | none |
| #16 | 2026-12-02 | `dcab2cd` | Access Tokens page shows a ready-made Claude Desktop config as well as the Claude Code command; full release history; Claude Desktop setup guide | Frontend; docs | No | Frontend deploy | Optional: `MCP_PUBLIC_URL` in the frontend's `.env` fills in the address |
| #17 | 2026-12-02 | see `gh pr view 17` | README: Claude Desktop setup details (no tunnel when MCP-Service runs locally; replacing `<mcp-url>`); #16 merge commit | none (docs) | No | Nothing to deploy | none |

- **Frontend deploy:** `npm ci`, `npm run build` and `pm2 restart smashing` in `Auth-FrontEnd`, then hard-refresh open tabs.
- **API deploy:** `npm ci` and `pm2 restart <api process>` in `Auth-REST-API`.

When a new release is merged, add a row: its number, merge date and merge commit (`gh pr view <n> --json mergeCommit,mergedAt`), what it changes, and its steps and settings.

**Which releases does the VPS have?** On the VPS:

```bash
cd <repo root>
git fetch
git log --oneline --merges --first-parent -1                   # the newest release the VPS has pulled
git log --oneline --merges --first-parent HEAD..origin/main    # releases merged since, oldest last
```

Every release listed by the second command still needs deploying; find each in the table above. A release that has been pulled but not rebuilt and restarted isn't really deployed. For MCP-Service, the `.next/BUILD_ID` check in [Deploying updates](#4-deploying-updates) shows this.

---

### Bringing the VPS up to date

As of 2 December 2026, PRs #9 to #15 are not on the VPS. PRs #1 to #4 were confirmed working there on 20 October 2026. For #5 to #8, check with the commands under [Which releases does the VPS have?](#release-history). Bringing it up to date is a first deploy of MCP-Service combined with the access tokens release, and it picks up any of #5 to #8 along the way. In order:

1. **Back up the database**, then **update Auth-REST-API and run `npm run db:init`**: steps 1 and 2 of [Releases that change Auth-REST-API or the frontend](#releases-that-change-auth-rest-api-or-the-frontend). If #5 wasn't deployed yet, also update any cron job that runs the maintenance scripts (see #5 in the table).
2. **Update the frontend** (step 3 there). This also deploys #6 to #8 if they weren't on the VPS. #6's scraper settings are optional. Sign in and check the profile menu has **Access Tokens**, then create a short-lived token (e.g. "VPS check", 7 days).
3. **First deploy of MCP-Service:** [First deploy](#2-first-deploy), steps 1 to 4. It's a first deploy, so use `pm2 start ecosystem.config.cjs` and `pm2 save` rather than `pm2 restart`.
4. **Check everything at once** with the token from step 2:

   ```bash
   cd <repo root>/MCP-Service
   SMOKE_EMAIL=you@example.com SMOKE_TOKEN=tw_pat_... SMOKE_WRITE=1 npm run smoke
   ```

   A `PASSED` result covers the API (tokens, the new table), share links and every MCP tool path. Then revoke the token on the Access Tokens page.

After this, later MCP-Service-only releases are a plain [Deploying updates](#4-deploying-updates).

## 5. Rolling back

```bash
cd <repo root>
git log --oneline -10 -- MCP-Service    # find the last good commit
git checkout <good-commit> -- MCP-Service
cd MCP-Service && npm ci && npm run build && pm2 restart mcp-service
```

This changes only the MCP-Service folder. Afterwards, `git status` will show it as modified. When a fix is merged, run `git checkout main -- MCP-Service` and do a normal update.

After rolling back, run the smoke test to confirm the older version works. If you roll back past PR #13, the smoke test goes too (it arrived in that release), so check by hand with the MCP Inspector instead (see [Check it works](#3-check-it-works)).

If the release also changed Auth-REST-API or the frontend, roll those back too, newest first (MCP-Service, then frontend, then API). For a database change, see **To undo** in [Releases that change Auth-REST-API or the frontend](#releases-that-change-auth-rest-api-or-the-frontend).

To stop the service completely: `pm2 stop mcp-service`. To remove it from pm2: `pm2 delete mcp-service && pm2 save`.

---

## 6. Making it reachable from outside (optional)

By default nothing outside the VPS can reach the service. Hosted chat clients (and Claude Desktop on another machine without a tunnel) need a public HTTPS address.

**Before you do this, know what becomes public:**

- **Anyone on the internet can read any user's wishlist by email**, and mark its items purchased or not, through the four public tools. They can already do both through the app's public wishlist page, but an MCP endpoint makes it easy to automate. Share links work too, but can't be guessed.
- **Everything else still needs a valid token,** a personal access token or a session token. That includes todos and every other tool that changes data. Access tokens can't reach account or admin routes.
- **Which clients can sign in:** clients that can send a header use an access token. That includes Claude Code, Claude Desktop's custom connectors (request headers, in beta) and Claude Desktop through `mcp-remote`; see the README's [Connecting Claude Desktop](README.md#connecting-claude-desktop). Clients that only take a URL connect anonymously and get the four public tools.
- **Hosted connectors share one IP.** Claude Desktop's custom connectors reach the service from Anthropic's servers, so anonymous connector users share one per-IP limit. With a token, each has their own.
- **Rate limits** are 30 requests a minute per IP for anonymous callers and 120 per token for signed-in callers, with a 300-per-IP ceiling on everything. They are kept in this one process only.

**Use a separate subdomain** such as `mcp.your-domain`, and expose only `/mcp`. Don't add these paths under the frontend's domain: the frontend has its own `/api/...` routes, and `/api/chat` would clash with them. Leave `/api/chat` unexposed until a frontend chat panel needs it.

Example nginx site (`/etc/nginx/sites-available/mcp`):

```nginx
server {
    server_name mcp.your-domain;

    location = /mcp {
        proxy_pass http://127.0.0.1:3100/mcp;
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;   # the per-IP rate limits use this
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Authorization $http_authorization;

        # MCP responses can stream; don't buffer them or cut them off early
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 300s;
    }

    location / {
        return 404;
    }

    listen 80;
}
```

Then enable it and add HTTPS:

```bash
sudo ln -s /etc/nginx/sites-available/mcp /etc/nginx/sites-enabled/mcp
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d mcp.your-domain    # adds the HTTPS listener and the redirect
```

Point the subdomain's DNS A record at the VPS before running certbot. The MCP URL for clients is then `https://mcp.your-domain/mcp`.

The per-IP rate limits read `X-Forwarded-For`, which `$remote_addr` above sets from the real client address. Set it this way, not with `$proxy_add_x_forwarded_for`: that appends to whatever the client sent, so a caller could fake their IP and dodge the limit.

---

## 7. Troubleshooting

Start with `pm2 logs mcp-service`. Each tool call logs a line like `[tool] get-todos via=mcp user=<id> ok ms=12`, or `error="…"` with the reason, so you can see who called what and why it failed. Other errors go to the separate error log (`pm2 logs mcp-service --err`). For a full check, run the smoke test (see [Check it works](#3-check-it-works)).

| Symptom | Likely cause | Fix |
|---|---|---|
| `curl` gets `Connection refused` | The process isn't running, or crashed on start | `pm2 status`, then the error log. A missing build (`.next` absent) is the usual cause: run `npm run build`. |
| Every signed-in call fails with a 401 | The token expired or was revoked (a session token after 24h; an access token after its expiry, a revoke, or a password change), or `API_BASE_URL` points at the wrong place | Create a new access token on the Access Tokens page. Check `curl -s $API_BASE_URL/health` from the VPS. |
| Public tools say "Invalid share link" | The link was copied incompletely, or it's not one the app issued | Copy the whole link from the wishlist page's Create Link, or pass just the part after `/shared-wishlist/`. |
| Public tools say "No wishlist found for …" | No account with that email | Check the address. Emails are matched case-insensitively. |
| Every tool fails with a connection error | Auth-REST-API is down or on a different port | Check its pm2 process and `API_BASE_URL`. |
| `add-item-from-url` is missing from the tool list | One of the three scraper variables is empty | Set all three, then `pm2 restart mcp-service`. |
| `add-item-from-url` says the site blocked the lookup | The store served a bot-check page to the scraper | Add the item by hand with `add-wishlist-item`. |
| `/api/chat` fails straight away | `ANTHROPIC_API_KEY` missing or wrong | Set it in `.env.local` and restart. |
| 429 "Too many requests" | Over a per-minute limit: 30 per IP without a token, 120 per token, 300 per IP overall | Wait for the `Retry-After` seconds, or raise `MCP_ANON_RATE_LIMIT_PER_MIN`, `MCP_RATE_LIMIT_PER_MIN` or `MCP_IP_RATE_LIMIT_PER_MIN` in `.env.local`. Without nginx in front, every anonymous caller shares one bucket. |
| A client sees only 4 tools | It is connecting without a token, so only the public tools are listed | Expected. Add `Authorization: Bearer tw_pat_…` to see the rest. A client that sends a bad token gets a 401 instead. |
| No `[tool]` lines in the log | `LOG_TOOL_CALLS=false` in `.env.local`, or no tool has been called yet | Remove the setting and restart. Connecting and listing tools alone doesn't log. |
| Code changes don't seem to apply | The build or restart didn't happen | See [Deploying updates](#4-deploying-updates): check the commit and `.next/BUILD_ID`. |
| A logged-out session or revoked access token still connects for a short while | Token checks are cached for 60s | Expected: the connection succeeds, but tool calls fail at once because each call is checked again by Auth-REST-API. Lower or disable the cache with `AUTH_CACHE_TTL_MS`. |
| An access token gets 403 "cannot be used here" | It was sent to an account route (tokens, sessions, password, admin) | By design: access tokens only reach wishlist, todo and `/me` data. Sign in for account changes. |
| Every access token stopped working at once | The password was changed or reset, which revokes them all | Create new tokens on the Access Tokens page. |
| The Access Tokens page errors, or the API logs "no such table: access_tokens" | `npm run db:init` wasn't run after deploying the API | Run it in `Auth-REST-API`, then restart the API. |
| The backup command says `BACKUP FAILED`, or the integrity check isn't `ok` | Wrong database path, no space left, or a damaged source file | Check `DB_PATH` and free space (`df -h`). Don't run `db:init` until a backup reports `integrity: ok`. |
| A file in `data/backup/` has `-wal` or `-shm` files next to it | They were copied from the live database, not made for that backup | Delete those two files. A backup made with the step 1 command is one complete file. If SQLite applied the wrong journal to it, it may already be damaged. |
| No **Access Tokens** item in the profile menu | The frontend wasn't rebuilt, or the browser tab is stale | Rebuild and restart `smashing`, then hard-refresh. |
| `update-todo` or `delete-todo` is missing from the tool list | MCP-Service is on an older build | Deploy the latest MCP-Service and check `.next/BUILD_ID` (see [Deploying updates](#4-deploying-updates)). |
