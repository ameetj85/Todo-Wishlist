import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";

// Smoke test for a running MCP-Service: connects as a real MCP client and
// checks the deployed tools against the real Auth-REST-API. Read-only unless
// `write` is set, and then it only adds a todo and deletes it again.
// Run it with `npm run smoke` (scripts/smoke.ts); the unit tests also run it
// against the in-process test server.

export interface SmokeOptions {
  mcpUrl: string;
  /** Email of an account with a wishlist, for the public lookup. */
  email?: string;
  /** A personal access token (or session token) for the signed-in checks. */
  token?: string;
  /**
   * Also add, update and delete a todo, and flip one wishlist item's purchased
   * flag through a share link and back. Needs `token`. Everything is restored.
   */
  write?: boolean;
  log?: (line: string) => void;
}

export interface SmokeResult {
  passed: number;
  failed: number;
  skipped: string[];
}

const PUBLIC_TOOLS = ["get-wishlist", "get-wishlist-item", "get-wishlist-unpurchased", "mark-wishlist-item-purchased"];
const EXEC = { toolCallId: "smoke", messages: [], context: {} } as never;

async function connect(mcpUrl: string, token?: string): Promise<MCPClient> {
  return createMCPClient({
    transport: { type: "http", url: mcpUrl, headers: token ? { Authorization: `Bearer ${token}` } : {} },
  });
}

/** Calls a tool; throws with the tool's own message if it returned an error. */
async function callTool(client: MCPClient, name: string, args: Record<string, unknown> = {}) {
  const tools = await client.tools();
  if (!tools[name]) throw new Error(`tool ${name} is not offered`);
  const result = (await tools[name].execute!(args as never, EXEC)) as {
    isError?: boolean;
    content: { type: string; text: string }[];
  };
  const text = result.content[0]?.text ?? "";
  if (result.isError) throw new Error(text);
  return JSON.parse(text);
}

export async function runSmoke(options: SmokeOptions): Promise<SmokeResult> {
  const log = options.log ?? ((line: string) => console.log(line));
  const result: SmokeResult = { passed: 0, failed: 0, skipped: [] };

  async function check(name: string, fn: () => Promise<string | void>) {
    try {
      const detail = await fn();
      result.passed++;
      log(`  ok    ${name}${detail ? ` (${detail})` : ""}`);
    } catch (error) {
      result.failed++;
      log(`  FAIL  ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  function skip(name: string, why: string) {
    result.skipped.push(name);
    log(`  skip  ${name}: ${why}`);
  }

  log(`Smoke test against ${options.mcpUrl}`);

  // --- Anonymous
  let anon: MCPClient | undefined;
  await check("anonymous client connects", async () => {
    anon = await connect(options.mcpUrl);
  });
  if (anon) {
    await check("anonymous callers see only the public tools", async () => {
      const names = (await anon!.listTools()).tools.map((t) => t.name).sort();
      if (JSON.stringify(names) !== JSON.stringify(PUBLIC_TOOLS)) throw new Error(`got ${names.join(", ")}`);
      return names.join(", ");
    });
    if (options.email) {
      await check("public get-wishlist by email", async () => {
        const data = await callTool(anon!, "get-wishlist", { email: options.email });
        return `${data.count} items, owner ${data.owner}`;
      });
    } else {
      skip("public get-wishlist by email", "set SMOKE_EMAIL");
    }
  }

  await check("a made-up token gets 401", async () => {
    const bogus = await connect(options.mcpUrl, "tw_pat_smoke-test-not-a-real-token").then(
      (c) => c,
      (error: unknown) => error,
    );
    if (!(bogus instanceof Error)) {
      await (bogus as MCPClient).close();
      throw new Error("connected with a made-up token");
    }
    if (!/401/.test(bogus.message)) throw new Error(bogus.message);
  });

  // --- Signed in
  if (!options.token) {
    skip("signed-in checks", "set SMOKE_TOKEN to an access token");
  } else {
    let user: MCPClient | undefined;
    await check("signed-in client connects", async () => {
      user = await connect(options.mcpUrl, options.token);
    });
    if (user) {
      await check("signed-in callers see the protected tools", async () => {
        const names = (await user!.listTools()).tools.map((t) => t.name);
        for (const required of ["get-todos", "add-todo", "update-todo", "delete-todo", "create-share-link"]) {
          if (!names.includes(required)) throw new Error(`missing ${required}`);
        }
        return `${names.length} tools`;
      });
      await check("get-todos", async () => `${(await callTool(user!, "get-todos")).count} todos`);

      let shareLink: string | undefined;
      await check("create-share-link", async () => {
        const data = await callTool(user!, "create-share-link");
        shareLink = data.url ?? data.shareToken;
        return data.url ? "full link (APP_URL set)" : "token only (APP_URL not set)";
      });
      if (anon && shareLink) {
        await check("public get-wishlist by share link", async () => {
          const data = await callTool(anon!, "get-wishlist", { shareLink });
          return `${data.count} items`;
        });
      }

      if (options.write) {
        await check("add, update and delete a todo", async () => {
          const added = (
            await callTool(user!, "add-todo", {
              name: "MCP smoke test",
              description: "Created by the MCP-Service smoke test; it deletes this itself.",
              category: "Smoke test",
            })
          ).added;
          try {
            const updated = (await callTool(user!, "update-todo", { todoId: added.todo_id, dueDate: "2099-01-01" }))
              .updated;
            if (updated.due_date !== "2099-01-01") throw new Error("update-todo didn't change the due date");
          } finally {
            await callTool(user!, "delete-todo", { todoId: added.todo_id });
          }
          return `todo ${added.todo_id} created, updated and deleted`;
        });

        if (anon && shareLink) {
          await check("mark an item purchased by share link, then undo", async () => {
            const { items } = await callTool(anon!, "get-wishlist", { shareLink });
            if (items.length === 0) return "skipped: the wishlist is empty";
            const item = items[0];
            const flipped = (
              await callTool(anon!, "mark-wishlist-item-purchased", { shareLink, itemId: item.item_id, purchased: !item.purchased })
            ).updated;
            try {
              if (flipped.purchased === item.purchased) throw new Error("the purchased flag didn't change");
            } finally {
              await callTool(anon!, "mark-wishlist-item-purchased", { shareLink, itemId: item.item_id, purchased: item.purchased });
            }
            return `item ${item.item_id} flipped and restored`;
          });
        }
      } else {
        skip("write checks", "set SMOKE_WRITE=1 to add, update and delete a todo");
      }
      await user.close();
    }
  }

  await anon?.close();
  log(`${result.failed === 0 ? "PASSED" : "FAILED"}: ${result.passed} passed, ${result.failed} failed, ${result.skipped.length} skipped`);
  return result;
}
