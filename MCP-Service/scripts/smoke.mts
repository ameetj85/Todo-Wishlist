// npm run smoke
//
// Checks a running MCP-Service against the real Auth-REST-API. Settings come
// from the environment:
//   SMOKE_MCP_URL   default http://127.0.0.1:3100/mcp
//   SMOKE_EMAIL     an account's email, for the public wishlist lookup
//   SMOKE_TOKEN     a personal access token, for the signed-in checks
//   SMOKE_WRITE=1   also add, update and delete a todo (it cleans up after itself)
// Exits with code 1 if any check fails.

import { runSmoke } from "../src/smoke";

const result = await runSmoke({
  mcpUrl: process.env.SMOKE_MCP_URL?.trim() || "http://127.0.0.1:3100/mcp",
  email: process.env.SMOKE_EMAIL?.trim() || undefined,
  token: process.env.SMOKE_TOKEN?.trim() || undefined,
  write: process.env.SMOKE_WRITE === "1",
});

process.exitCode = result.failed === 0 ? 0 : 1;
