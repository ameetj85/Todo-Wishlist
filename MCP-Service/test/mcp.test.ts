import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
import {
  OWNER_EMAIL,
  SHARE_TOKEN,
  startMockApi,
  startMockScraper,
  serveHandler,
  VALID_PAT,
  VALID_TOKEN,
  type MockState,
} from "./helpers";

const SCRAPER_SECRET = "scraper-test-secret";
const EXEC_OPTS = { toolCallId: "t", messages: [], context: {} } as never;

let api: Awaited<ReturnType<typeof startMockApi>>;
let scraper: Awaited<ReturnType<typeof startMockScraper>>;
let mcpServer: Awaited<ReturnType<typeof serveHandler>>;
let mcpUrl: string;
let state: MockState;
let clearAuthCache: () => void;
let client: MCPClient;

async function connect(token?: string) {
  return createMCPClient({
    transport: { type: "http", url: mcpUrl, headers: token ? { Authorization: `Bearer ${token}` } : {} },
  });
}

/** Calls a tool and parses its JSON text result. */
async function call(name: string, args: Record<string, unknown> = {}, via: MCPClient = client) {
  const tools = await via.tools();
  const result = (await tools[name].execute!(args as never, EXEC_OPTS)) as {
    isError?: boolean;
    content: { type: string; text: string }[];
  };
  const text = result.content[0].text;
  return { isError: !!result.isError, text, data: result.isError ? undefined : JSON.parse(text) };
}

before(async () => {
  api = await startMockApi();
  state = api.state;
  scraper = await startMockScraper(SCRAPER_SECRET, state);

  // Env must be set before the route module is imported.
  process.env.API_BASE_URL = api.url;
  process.env.APP_URL = "https://wishlist.example";
  process.env.URL_SCRAPER_API_URL = scraper.url;
  process.env.SCRAPER_JWT_SECRET = SCRAPER_SECRET;
  process.env.SCRAPER_CLIENT_ID = "mcp-service";
  process.env.MCP_RATE_LIMIT_PER_MIN = "100000";
  process.env.MCP_ANON_RATE_LIMIT_PER_MIN = "100000";
  process.env.MCP_IP_RATE_LIMIT_PER_MIN = "100000";

  ({ clearAuthCache } = await import("../src/lib/auth"));
  const route = await import("../app/mcp/route");
  mcpServer = await serveHandler(route.POST);
  mcpUrl = `${mcpServer.url}/mcp`;
  client = await connect(VALID_TOKEN);
});

after(async () => {
  await client?.close();
  mcpServer?.close();
  scraper?.close();
  api?.close();
});

describe("auth", () => {
  test("anonymous callers can use the public wishlist tools, and no token is sent to the API", async () => {
    const anon = await connect();
    try {
      const sent = state.publicCalls.length;
      for (const [name, args] of [
        ["get-wishlist", { email: OWNER_EMAIL }],
        ["get-wishlist-unpurchased", { email: OWNER_EMAIL }],
        ["get-wishlist-item", { email: OWNER_EMAIL, itemId: 1 }],
      ] as const) {
        const res = await call(name, args, anon);
        assert.ok(!res.isError, `${name}: ${res.text}`);
      }
      assert.equal(state.publicCalls.length - sent, 3);
      assert.ok(state.publicCalls.every((c) => !c.sentAuth), "public lookups must not carry a token");
    } finally {
      await anon.close();
    }
  });

  test("mark-wishlist-item-purchased works without sign-in, by email or share link, and can be undone", async () => {
    const anon = await connect();
    try {
      const sent = state.publicCalls.length;
      const byEmail = await call("mark-wishlist-item-purchased", { email: OWNER_EMAIL, itemId: 1 }, anon);
      assert.ok(!byEmail.isError, byEmail.text);
      assert.deepEqual(byEmail.data.updated, { item_id: 1, title: "Headphones", purchased: true });
      assert.equal(state.items.find((i) => i.item_id === 1)?.purchased, true);

      const undo = await call("mark-wishlist-item-purchased", { shareLink: SHARE_TOKEN, itemId: 1, purchased: false }, anon);
      assert.equal(undo.data.updated.purchased, false);
      assert.equal(state.items.find((i) => i.item_id === 1)?.purchased, false);

      const calls = state.publicCalls.slice(sent);
      assert.deepEqual(calls.map((c) => c.lookup), [`mark-email:${OWNER_EMAIL}`, `mark-token:${SHARE_TOKEN}`]);
      assert.ok(calls.every((c) => !c.sentAuth), "the public endpoints must not receive a token");
    } finally {
      await anon.close();
    }
  });

  test("mark-wishlist-item-purchased gives clear errors and changes nothing on bad input", async () => {
    const before = JSON.stringify(state.items);
    const forged = await call("mark-wishlist-item-purchased", { shareLink: "forged.token.sig", itemId: 1 });
    assert.ok(forged.isError);
    assert.match(forged.text, /Invalid share link/);
    const missing = await call("mark-wishlist-item-purchased", { email: OWNER_EMAIL, itemId: 999 });
    assert.ok(missing.isError);
    assert.match(missing.text, /not found/);
    const neither = await call("mark-wishlist-item-purchased", { itemId: 1 });
    assert.ok(neither.isError);
    assert.equal(JSON.stringify(state.items), before);
  });

  test("anonymous callers are only shown the public tools", async () => {
    const anon = await connect();
    try {
      const names = (await anon.listTools()).tools.map((t) => t.name).sort();
      assert.deepEqual(names, ["get-wishlist", "get-wishlist-item", "get-wishlist-unpurchased", "mark-wishlist-item-purchased"]);
    } finally {
      await anon.close();
    }
  });

  test("anonymous callers can't run protected tools by name either, and nothing changes", async () => {
    const anon = await connect();
    try {
      const items = JSON.stringify(state.items);
      const todos = JSON.stringify(state.todos);
      for (const [name, args] of [
        ["get-todos", {}],
        ["create-share-link", {}],
        ["add-wishlist-item", { title: "Sneaky" }],
        ["update-wishlist-item", { itemId: 1, priority: 0 }],
        ["delete-wishlist-item", { itemId: 1, confirmPurchased: true }],
        ["add-item-from-url", { url: "https://shop.example/x" }],
        ["add-todo", { name: "x", description: "x", category: "x" }],
        ["complete-todo", { todoId: 1 }],
        ["update-todo", { todoId: 1, name: "x" }],
        ["delete-todo", { todoId: 1 }],
      ] as const) {
        // A direct tools/call, as a client that ignores the tool list would send it.
        const res = await anon.callTool({ name, arguments: args }).then(
          (r) => ({ isError: !!r.isError, text: JSON.stringify(r.content) }),
          (e: Error) => ({ isError: true, text: e.message }),
        );
        assert.ok(res.isError, `${name} should be refused`);
        assert.match(res.text, /not found|unknown tool|needs sign-in/i, `${name}: ${res.text}`);
      }
      assert.equal(JSON.stringify(state.items), items);
      assert.equal(JSON.stringify(state.todos), todos);
    } finally {
      await anon.close();
    }
  });

  test("a token that is sent but invalid gets a 401, not anonymous access", async () => {
    await assert.rejects(connect("wrong-token"), /401/);
  });

  test("a personal access token works like a session token", async () => {
    const viaPat = await connect(VALID_PAT);
    try {
      const res = await call("get-todos", {}, viaPat);
      assert.ok(!res.isError, res.text);
      assert.equal(res.data.count, state.todos.length);
    } finally {
      await viaPat.close();
    }
  });

  test("caches successful token checks", async () => {
    clearAuthCache();
    const before = state.meCalls;
    await call("get-todos");
    await call("get-todos");
    await call("create-share-link");
    assert.equal(state.meCalls - before, 1, "only the first request should call /api/auth/me");
  });
});

describe("tool list", () => {
  test("exposes every tool with the right annotations", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      "add-item-from-url",
      "add-todo",
      "add-wishlist-item",
      "complete-todo",
      "create-share-link",
      "delete-todo",
      "delete-wishlist-item",
      "get-todos",
      "get-wishlist",
      "get-wishlist-item",
      "get-wishlist-unpurchased",
      "mark-wishlist-item-purchased",
      "update-todo",
      "update-wishlist-item",
    ]);
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    assert.equal(byName["get-wishlist"].annotations?.readOnlyHint, true);
    assert.equal(byName["delete-wishlist-item"].annotations?.destructiveHint, true);
    assert.equal(byName["add-wishlist-item"].annotations?.readOnlyHint, false);
  });
});

describe("wishlist tools", () => {
  test("get-wishlist returns all items without images", async () => {
    const { data, text } = await call("get-wishlist", { email: OWNER_EMAIL });
    assert.ok(data.count >= 2);
    assert.ok(!text.includes("item_image"));
  });

  test("get-wishlist-unpurchased filters out purchased items", async () => {
    const { data } = await call("get-wishlist-unpurchased", { email: OWNER_EMAIL });
    assert.ok(data.items.every((i: { purchased: boolean }) => !i.purchased));
    assert.ok(data.items.some((i: { title: string }) => i.title === "Headphones"));
  });

  test("get-wishlist-item returns one item, and a clear error for a missing one", async () => {
    assert.equal((await call("get-wishlist-item", { email: OWNER_EMAIL, itemId: 1 })).data.item.title, "Headphones");
    const missing = await call("get-wishlist-item", { email: OWNER_EMAIL, itemId: 999 });
    assert.ok(missing.isError);
    assert.match(missing.text, /not found/i);
  });

  test("an unknown email gets a clear error", async () => {
    const res = await call("get-wishlist", { email: "nobody@example.com" });
    assert.ok(res.isError);
    assert.match(res.text, /No wishlist found for nobody@example.com/);
  });

  test("create-share-link returns a full frontend URL", async () => {
    const { data } = await call("create-share-link");
    assert.equal(data.url, "https://wishlist.example/shared-wishlist/share.abc.sig");
  });

  test("add-wishlist-item and update-wishlist-item", async () => {
    const added = (await call("add-wishlist-item", { title: "Kettle", price: 40, priority: 0 })).data.added;
    assert.equal(added.title, "Kettle");
    const updated = (await call("update-wishlist-item", { itemId: added.item_id, priority: 2, purchased: true })).data.updated;
    assert.equal(updated.priority, 2);
    assert.equal(updated.purchased, true);
  });

  test("update-wishlist-item needs at least one change", async () => {
    const res = await call("update-wishlist-item", { itemId: 1 });
    assert.ok(res.isError);
  });

  test("delete-wishlist-item refuses a purchased item until confirmed", async () => {
    const refused = await call("delete-wishlist-item", { itemId: 2 });
    assert.ok(refused.isError);
    assert.match(refused.text, /confirmPurchased/);
    assert.ok(state.items.some((i) => i.item_id === 2), "item must still exist");

    const deleted = await call("delete-wishlist-item", { itemId: 2, confirmPurchased: true });
    assert.equal(deleted.data.deleted.item_id, 2);
    assert.ok(!state.items.some((i) => i.item_id === 2));
  });

  test("add-item-from-url fills in title, price and image from the scraper", async () => {
    const { data } = await call("add-item-from-url", { url: "https://shop.example/espresso", priority: 2 });
    assert.equal(data.added.title, "Espresso Machine");
    assert.equal(data.added.price, 349.99);
    assert.equal(data.added.priority, 2);
    assert.equal(data.imageFound, true);
    assert.equal(state.scrapeCalls.at(-1)?.clientId, "mcp-service");
    const stored = state.items.find((i) => i.title === "Espresso Machine");
    assert.equal(stored?.item_image, "UklGRg==", "image is saved even though it is hidden from the model");
  });

  test("add-item-from-url adds nothing when the site blocks the lookup", async () => {
    const count = state.items.length;
    const res = await call("add-item-from-url", { url: "https://blocked.example/thing" });
    assert.ok(res.isError);
    assert.match(res.text, /blocked/);
    assert.equal(state.items.length, count);
  });
});

describe("share links", () => {
  const link = `https://wishlist.example/shared-wishlist/${encodeURIComponent(SHARE_TOKEN)}`;

  test("the public tools accept a full share link or just its token, with no sign-in", async () => {
    const anon = await connect();
    try {
      const all = await call("get-wishlist", { shareLink: link }, anon);
      assert.ok(!all.isError, all.text);
      assert.equal(all.data.owner, "Test");

      const unpurchased = await call("get-wishlist-unpurchased", { shareLink: SHARE_TOKEN }, anon);
      assert.ok(unpurchased.data.items.every((i: { purchased: boolean }) => !i.purchased));

      const item = await call("get-wishlist-item", { shareLink: link, itemId: 1 }, anon);
      assert.equal(item.data.item.title, "Headphones");

      assert.equal(state.publicCalls.at(-1)?.lookup, `token:${SHARE_TOKEN}`);
      assert.ok(state.publicCalls.every((c) => !c.sentAuth));
    } finally {
      await anon.close();
    }
  });

  test("a link from create-share-link works with the public tools", async () => {
    const { data } = await call("create-share-link");
    const res = await call("get-wishlist", { shareLink: data.url });
    assert.ok(!res.isError, res.text);
  });

  test("an invalid link, or neither or both of email and link, gets a clear error", async () => {
    const bad = await call("get-wishlist", { shareLink: "https://wishlist.example/shared-wishlist/forged" });
    assert.ok(bad.isError);
    assert.match(bad.text, /Invalid share link/);

    const neither = await call("get-wishlist", {});
    assert.ok(neither.isError);
    assert.match(neither.text, /email or a share link/);

    const both = await call("get-wishlist", { email: OWNER_EMAIL, shareLink: SHARE_TOKEN });
    assert.ok(both.isError);
    assert.match(both.text, /not both/);
  });
});

describe("todo tools", () => {
  test("get-todos with filters", async () => {
    assert.equal((await call("get-todos")).data.count, 2);
    assert.equal((await call("get-todos", { openOnly: true })).data.count, 1);
    assert.equal((await call("get-todos", { dueTodayOrOverdue: true })).data.todos[0].name, "Buy milk");
  });

  test("add-todo and complete-todo", async () => {
    const added = (await call("add-todo", { name: "Call mum", description: "Call mum", category: "Family", dueDate: "2026-12-24" })).data.added;
    assert.equal(added.due_date, "2026-12-24");
    const done = (await call("complete-todo", { todoId: added.todo_id })).data.updated;
    assert.equal(done.completed, true);
  });

  test("update-todo changes only the fields passed, and null clears the due date", async () => {
    const updated = (await call("update-todo", { todoId: 1, category: "Shopping", dueDate: null })).data.updated;
    assert.equal(updated.category, "Shopping");
    assert.equal(updated.due_date, null);
    assert.equal(updated.name, "Buy milk", "untouched fields stay");

    const empty = await call("update-todo", { todoId: 1 });
    assert.ok(empty.isError);
    assert.match(empty.text, /at least one field/);
  });

  test("delete-todo removes the todo and says which one", async () => {
    const added = (await call("add-todo", { name: "Temp", description: "Temp", category: "x" })).data.added;
    const res = (await call("delete-todo", { todoId: added.todo_id })).data;
    assert.deepEqual(res.deleted, { todo_id: added.todo_id, name: "Temp" });
    assert.ok(!state.todos.some((t) => t.todo_id === added.todo_id));

    const missing = await call("delete-todo", { todoId: 9999 });
    assert.ok(missing.isError);
    assert.match(missing.text, /not found/i);
  });
});

describe("rate limiting", () => {
  test("returns 429 with Retry-After once over the limit", async () => {
    const { createRateLimiter } = await import("../src/lib/rateLimit");
    const limiter = createRateLimiter(2);
    const req = () => new Request("http://x/mcp", { headers: { authorization: "Bearer someone" } });
    assert.equal(limiter.check(req()), undefined);
    assert.equal(limiter.check(req()), undefined);
    const blocked = limiter.check(req());
    assert.equal(blocked?.status, 429);
    assert.ok(Number(blocked?.headers.get("retry-after")) > 0);
    // A different caller has its own budget.
    assert.equal(limiter.check(new Request("http://x/mcp", { headers: { authorization: "Bearer other" } })), undefined);
  });
});

describe("rate limits for /mcp", () => {
  function req(headers: Record<string, string>) {
    return new Request("http://x/mcp", { method: "POST", headers });
  }

  test("anonymous callers get the stricter per-IP limit; signed-in callers their own per-token limit", async () => {
    const { createMcpRateLimits } = await import("../src/lib/rateLimit");
    const saved = { ...process.env };
    process.env.MCP_ANON_RATE_LIMIT_PER_MIN = "2";
    process.env.MCP_RATE_LIMIT_PER_MIN = "3";
    process.env.MCP_IP_RATE_LIMIT_PER_MIN = "100";
    try {
      const limits = createMcpRateLimits();
      const anon = { "x-forwarded-for": "203.0.113.7" };
      assert.equal(limits.check(req(anon)), undefined);
      assert.equal(limits.check(req(anon)), undefined);
      assert.equal(limits.check(req(anon))?.status, 429, "third anonymous request is over the limit of 2");

      // The same IP with a token is counted separately, against the higher limit.
      const signed = { ...anon, authorization: "Bearer someone" };
      for (let i = 0; i < 3; i++) assert.equal(limits.check(req(signed)), undefined);
      assert.equal(limits.check(req(signed))?.status, 429);
    } finally {
      process.env = saved;
    }
  });

  test("rotating made-up tokens can't get past the per-IP ceiling", async () => {
    const { createMcpRateLimits } = await import("../src/lib/rateLimit");
    const saved = { ...process.env };
    process.env.MCP_IP_RATE_LIMIT_PER_MIN = "5";
    process.env.MCP_RATE_LIMIT_PER_MIN = "100";
    try {
      const limits = createMcpRateLimits();
      const results = Array.from({ length: 6 }, (_, i) =>
        limits.check(req({ "x-forwarded-for": "198.51.100.9", authorization: `Bearer fake-${i}` })),
      );
      assert.deepEqual(results.slice(0, 5), [undefined, undefined, undefined, undefined, undefined]);
      assert.equal(results[5]?.status, 429);
    } finally {
      process.env = saved;
    }
  });
});

describe("tool-call log", () => {
  async function captureLogs(fn: () => Promise<unknown>) {
    const lines: string[] = [];
    const original = console.log;
    console.log = (...args: unknown[]) => {
      if (String(args[0]).startsWith("[tool]")) lines.push(args.join(" "));
      else original(...args);
    };
    try {
      await fn();
    } finally {
      console.log = original;
    }
    return lines;
  }

  test("logs one line per call with the tool, route, user and outcome", async () => {
    const lines = await captureLogs(() => call("get-todos"));
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^\[tool\] get-todos via=mcp user=u1 ok ms=\d+$/);
  });

  test("anonymous calls are logged as anonymous, and emails in errors are masked", async () => {
    const anon = await connect();
    try {
      const lines = await captureLogs(() => call("get-wishlist", { email: "nobody@example.com" }, anon));
      assert.equal(lines.length, 1);
      assert.match(lines[0], /^\[tool\] get-wishlist via=mcp user=anonymous error="No wishlist found for <email>\." ms=\d+$/);
      assert.ok(!lines[0].includes("nobody@example.com"));
    } finally {
      await anon.close();
    }
  });

  test("LOG_TOOL_CALLS=false turns it off", async () => {
    process.env.LOG_TOOL_CALLS = "false";
    try {
      assert.deepEqual(await captureLogs(() => call("get-todos")), []);
    } finally {
      delete process.env.LOG_TOOL_CALLS;
    }
  });
});

describe("smoke test script", () => {
  test("passes against a healthy service, including the write checks", async () => {
    const { runSmoke } = await import("../src/smoke");
    const lines: string[] = [];
    const todosBefore = state.todos.length;
    const result = await runSmoke({
      mcpUrl,
      email: OWNER_EMAIL,
      token: VALID_PAT,
      write: true,
      log: (line) => lines.push(line),
    });
    assert.equal(result.failed, 0, lines.join("\n"));
    assert.equal(result.skipped.length, 0, lines.join("\n"));
    assert.ok(result.passed >= 10, lines.join("\n"));
    assert.equal(state.todos.length, todosBefore, "the write check cleans up after itself");
  });

  test("reports failures instead of throwing", async () => {
    const { runSmoke } = await import("../src/smoke");
    const lines: string[] = [];
    const result = await runSmoke({ mcpUrl, token: "wrong-token", log: (line) => lines.push(line) });
    assert.ok(result.failed > 0);
    assert.ok(lines.some((l) => l.includes("FAIL  signed-in client connects")), lines.join("\n"));
  });
});

describe("chat tools", () => {
  test("write and destructive tools need approval; read tools don't", async () => {
    const { chatToolApproval } = await import("../src/chat/tools");
    const approval = chatToolApproval();
    for (const name of ["add-wishlist-item", "update-wishlist-item", "delete-wishlist-item", "add-item-from-url", "add-todo", "complete-todo", "update-todo", "delete-todo", "mark-wishlist-item-purchased"]) {
      assert.equal(approval[name], "user-approval", name);
    }
    for (const name of ["get-wishlist", "get-wishlist-unpurchased", "get-wishlist-item", "create-share-link", "get-todos"]) {
      assert.equal(approval[name], undefined, name);
    }
  });

  test("chat tools call the API directly with the bound token", async () => {
    const { buildChatTools } = await import("../src/chat/tools");
    const tools = buildChatTools(VALID_TOKEN, "u1");
    const result = (await tools["get-wishlist-item"].execute!({ email: OWNER_EMAIL, itemId: 1 } as never, EXEC_OPTS)) as {
      item: { title: string };
    };
    assert.equal(result.item.title, "Headphones");
  });
});
