import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { verifyToken } from "../../src/lib/auth";
import { createRateLimiter } from "../../src/lib/rateLimit";
import { registerTools } from "../../src/mcp/register";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handler = createMcpHandler(registerTools, {
  serverInfo: { name: "wishlist-mcp", version: "1.2.0" },
});

/**
 * Sign-in is optional: with no Authorization header the request runs anonymously
 * and only public tools work (src/tools, auth "public"). A token that IS sent but
 * is invalid or expired gets a 401, so a client finds out its session is bad
 * instead of being quietly downgraded to anonymous.
 */
async function verifyOptionalToken(req: Request, bearerToken?: string) {
  if (!bearerToken) return undefined;
  const info = await verifyToken(req, bearerToken);
  if (!info) throw new OAuthError(OAuthErrorCode.InvalidToken, "Invalid or expired session token");
  return info;
}

const authHandler = withMcpAuth(handler, verifyOptionalToken, { required: false });

// Anonymous callers are limited per IP, signed-in callers per token.
const limiter = createRateLimiter(Number(process.env.MCP_RATE_LIMIT_PER_MIN ?? 120));

async function route(req: Request): Promise<Response> {
  return limiter.check(req) ?? authHandler(req);
}

export { route as GET, route as POST, route as DELETE };
