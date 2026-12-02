import { createHmac } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

export const VALID_TOKEN = "test-token";
/** A personal access token. The mock treats it like a session, as Auth-REST-API does on data routes. */
export const VALID_PAT = "tw_pat_test-personal-access-token";
export const SHARE_TOKEN = "share.abc.sig";
export const OWNER_EMAIL = "owner@example.com";

export interface MockState {
  items: Record<string, unknown>[];
  todos: Record<string, unknown>[];
  meCalls: number;
  publicCalls: { lookup: string; sentAuth: boolean }[];
  scrapeCalls: { url: string; clientId: string }[];
}

function freshState(): MockState {
  return {
    items: [
      { item_id: 1, userid: "u1", title: "Headphones", description: "Noise cancelling", url: null, item_image: "AAAA", price: 199, priority: 2, quantity: 1, purchased: false, sequence: 0, created_date: "2026-11-01" },
      { item_id: 2, userid: "u1", title: "Book", description: null, url: null, item_image: null, price: 20, priority: 1, quantity: 1, purchased: true, sequence: 1, created_date: "2026-11-02" },
    ],
    todos: [
      { todo_id: 1, user_id: "u1", name: "Buy milk", description: "Buy milk", due_date: "2026-01-01", remind_me: false, reminder_date: null, reminder_sent: false, created_date: "2026-01-01", category: "Errands", completed: false },
      { todo_id: 2, user_id: "u1", name: "Taxes", description: "File taxes", due_date: null, remind_me: false, reminder_date: null, reminder_sent: false, created_date: "2026-01-01", category: "Admin", completed: true },
    ],
    meCalls: 0,
    publicCalls: [],
    scrapeCalls: [],
  };
}

async function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
}

function listen(server: http.Server): Promise<string> {
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)),
  );
}

/** A small in-memory stand-in for the Auth-REST-API endpoints the tools call. */
export async function startMockApi() {
  const state = freshState();
  const server = http.createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const url = new URL(req.url!, "http://x");

    // Public endpoint: no login. Records whether a caller leaked a token to it.
    if (url.pathname === "/api/wishlist/public/by-email") {
      state.publicCalls.push({ lookup: `email:${url.searchParams.get("email")}`, sentAuth: !!req.headers.authorization });
      if (url.searchParams.get("email") !== OWNER_EMAIL) return send(200, { found: false, user: null, items: [] });
      return send(200, { found: true, user: { name: "Test" }, items: state.items });
    }
    if (url.pathname === "/api/wishlist/public/by-token") {
      state.publicCalls.push({ lookup: `token:${url.searchParams.get("token")}`, sentAuth: !!req.headers.authorization });
      if (url.searchParams.get("token") !== SHARE_TOKEN) return send(400, { error: "Invalid share link" });
      return send(200, { found: true, user: { name: "Test" }, items: state.items });
    }

    // Public "mark as purchased" endpoints, as the app's public and shared pages use them.
    if (req.method === "PATCH" && (url.pathname === "/api/wishlist/public/purchased" || url.pathname === "/api/wishlist/public/by-token/purchased")) {
      const body = await readJson(req);
      const byToken = url.pathname.includes("by-token");
      state.publicCalls.push({ lookup: byToken ? `mark-token:${body.token}` : `mark-email:${body.email}`, sentAuth: !!req.headers.authorization });
      if (byToken && body.token !== SHARE_TOKEN) return send(400, { error: "Invalid share link" });
      if (!byToken && body.email !== OWNER_EMAIL) return send(404, { error: "Wishlist owner not found" });
      if (typeof body.purchased !== "boolean") return send(400, { error: "purchased must be a boolean" });
      const item = state.items.find((i) => i.item_id === body.item_id);
      if (!item) return send(404, { error: "Wishlist item not found" });
      item.purchased = body.purchased;
      return send(200, { item });
    }

    const auth = req.headers.authorization;
    if (auth !== `Bearer ${VALID_TOKEN}` && auth !== `Bearer ${VALID_PAT}`) return send(401, { error: "Unauthorized" });

    const path = url.pathname;
    const method = req.method!;
    const itemMatch = /^\/api\/wishlist\/(\d+)$/.exec(path);

    if (path === "/api/auth/me") {
      state.meCalls++;
      return send(200, { user: { id: "u1", email: OWNER_EMAIL, name: "Test", isVerified: true } });
    }
    if (path === "/api/wishlist" && method === "GET") return send(200, { items: state.items });
    if (path === "/api/wishlist" && method === "POST") {
      const body = await readJson(req);
      const item = { item_id: state.items.length + 10, userid: "u1", description: null, url: null, item_image: null, price: 0, priority: 1, quantity: 1, purchased: false, sequence: 99, created_date: "2026-12-01", ...body };
      state.items.push(item);
      return send(201, { item });
    }
    if (path === "/api/wishlist/share-link" && method === "POST") return send(200, { token: SHARE_TOKEN });
    if (itemMatch) {
      const item = state.items.find((i) => i.item_id === Number(itemMatch[1]));
      if (!item) return send(404, { error: "Wishlist item not found" });
      if (method === "GET") return send(200, { item });
      if (method === "PUT") return send(200, { item: Object.assign(item, await readJson(req)) });
      if (method === "DELETE") {
        state.items = state.items.filter((i) => i !== item);
        return send(200, { message: "Wishlist item deleted successfully" });
      }
    }
    if (path === "/api/todos" && method === "GET") {
      const dueOpen = url.searchParams.get("due_today_open") === "1";
      const todos = dueOpen ? state.todos.filter((t) => !t.completed && t.due_date) : state.todos;
      return send(200, { todos });
    }
    if (path === "/api/todos" && method === "POST") {
      const body = await readJson(req);
      const todo = { todo_id: state.todos.length + 10, user_id: "u1", completed: false, remind_me: false, reminder_date: null, reminder_sent: false, created_date: "2026-12-01", ...body };
      state.todos.push(todo);
      return send(201, { todo });
    }
    if (path === "/api/todos" && method === "PUT") {
      const body = await readJson(req);
      const todo = state.todos.find((t) => t.todo_id === body.todo_id);
      if (!todo) return send(404, { error: "Todo not found" });
      const { todo_id: _id, ...changes } = body;
      return send(200, { todo: Object.assign(todo, changes) });
    }
    const todoMatch = /^\/api\/todos\/(\d+)$/.exec(path);
    if (todoMatch) {
      const todo = state.todos.find((t) => t.todo_id === Number(todoMatch[1]));
      if (!todo) return send(404, { error: "Todo not found" });
      if (method === "GET") return send(200, { todo });
      if (method === "DELETE") {
        state.todos = state.todos.filter((t) => t !== todo);
        return send(200, { message: "Todo deleted successfully" });
      }
    }
    send(404, { error: "Not found" });
  });
  const url = await listen(server);
  return { url, state, close: () => server.close() };
}

/** Mock URL scraper API. Verifies the HS256 token the same way the real one must. */
export async function startMockScraper(secret: string, state: MockState) {
  const server = http.createServer(async (req, res) => {
    const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
    const [h, p, sig] = token.split(".");
    const expected = createHmac("sha256", secret).update(`${h}.${p}`).digest("base64url");
    if (!sig || sig !== expected) {
      res.writeHead(401).end(JSON.stringify({ error: "bad token" }));
      return;
    }
    const claims = JSON.parse(Buffer.from(p, "base64url").toString());
    const { url } = await readJson(req);
    state.scrapeCalls.push({ url: String(url), clientId: claims.client_id });

    res.setHeader("content-type", "application/json");
    if (String(url).includes("blocked")) {
      res.writeHead(502).end(JSON.stringify({ error: "bot check" }));
      return;
    }
    res.end(JSON.stringify({ title: "Espresso Machine", price: 349.99, image: "UklGRg==" }));
  });
  const url = await listen(server);
  return { url, close: () => server.close() };
}

type Handler = (req: Request) => Promise<Response>;

/** Serves a Web-standard route handler over plain Node HTTP, so tests don't need a Next build. */
export async function serveHandler(handler: Handler) {
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
    const request = new Request(`http://127.0.0.1${req.url}`, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.concat(chunks),
    });
    const response = await handler(request);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) for await (const chunk of response.body) res.write(chunk);
    res.end();
  });
  const url = await listen(server);
  return { url, close: () => server.close() };
}
