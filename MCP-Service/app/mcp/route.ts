import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { verifyToken } from "../../src/lib/auth";
import { createRateLimiter } from "../../src/lib/rateLimit";
import { registerTools } from "../../src/mcp/register";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handler = createMcpHandler(registerTools, {
  serverInfo: { name: "wishlist-mcp", version: "1.1.0" },
});

// Every MCP request must carry `Authorization: Bearer <session token>`.
const authHandler = withMcpAuth(handler, verifyToken, { required: true });

const limiter = createRateLimiter(Number(process.env.MCP_RATE_LIMIT_PER_MIN ?? 120));

async function route(req: Request): Promise<Response> {
  return limiter.check(req) ?? authHandler(req);
}

export { route as GET, route as POST, route as DELETE };
