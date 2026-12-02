import { OAuthError, OAuthErrorCode } from "@modelcontextprotocol/server";
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { verifyToken } from "../../src/lib/auth";
import { createMcpRateLimits } from "../../src/lib/rateLimit";
import { registerAllTools, registerPublicTools } from "../../src/mcp/register";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const serverInfo = { name: "wishlist-mcp", version: "1.3.0" };

// Two MCP servers: anonymous callers are only shown the public tools; signed-in
// callers see everything. The service is stateless, so each request is routed
// on its own token.
const publicHandler = createMcpHandler(registerPublicTools, { serverInfo });
const signedInHandler = createMcpHandler(registerAllTools, { serverInfo });

/**
 * Sign-in is optional: with no Authorization header the request runs anonymously
 * and only public tools exist (src/tools, auth "public"). A token that IS sent but
 * is invalid or expired gets a 401, so a client finds out its token is bad
 * instead of being quietly downgraded to anonymous.
 */
async function verifyOptionalToken(req: Request, bearerToken?: string) {
  if (!bearerToken) return undefined;
  const info = await verifyToken(req, bearerToken);
  if (!info) throw new OAuthError(OAuthErrorCode.InvalidToken, "Invalid, expired or revoked token");
  return info;
}

// withMcpAuth puts the verified AuthInfo on req.auth (unset for anonymous requests).
const authHandler = withMcpAuth(
  (req: Request) => ((req as Request & { auth?: unknown }).auth ? signedInHandler(req) : publicHandler(req)),
  verifyOptionalToken,
  { required: false },
);

const limits = createMcpRateLimits();

async function route(req: Request): Promise<Response> {
  return limits.check(req) ?? authHandler(req);
}

export { route as GET, route as POST, route as DELETE };
