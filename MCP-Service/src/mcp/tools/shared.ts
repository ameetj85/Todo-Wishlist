import type { CallToolResult, ServerContext } from "@modelcontextprotocol/server";
import { WishlistApiError } from "../../lib/wishlistApi";

/** The session token withMcpAuth verified for this request. */
export function tokenFrom(ctx: ServerContext): string {
  const token = ctx.http?.authInfo?.token;
  if (!token) throw new WishlistApiError("Not authenticated.", 401);
  return token;
}

export function jsonResult(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

export function errorResult(err: unknown): CallToolResult {
  const message = err instanceof Error ? err.message : "Unexpected error";
  return { isError: true, content: [{ type: "text", text: message }] };
}
