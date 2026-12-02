import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { verifyToken } from "../../src/lib/auth";
import { registerTools } from "../../src/mcp/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handler = createMcpHandler(registerTools, {
  serverInfo: { name: "wishlist-mcp", version: "1.0.0" },
});

// Every MCP request must carry `Authorization: Bearer <session token>`.
const authHandler = withMcpAuth(handler, verifyToken, { required: true });

export { authHandler as GET, authHandler as POST, authHandler as DELETE };
