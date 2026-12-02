import type { AuthInfo } from "@modelcontextprotocol/server";
import { apiBaseUrl } from "./wishlistApi";

export interface ApiUser {
  id: string;
  email: string;
  name: string;
  isVerified: boolean;
  isAdmin?: boolean;
}

/**
 * Verifies the bearer token from the MCP request's Authorization header.
 *
 * Auth-REST-API issues opaque, database-backed session tokens (not JWTs), so
 * the only way to validate one is to ask the API. GET /api/auth/me returns the
 * user for a live session and 401 otherwise.
 */
export async function verifyToken(_req: Request, bearerToken?: string): Promise<AuthInfo | undefined> {
  if (!bearerToken) return undefined;

  const res = await fetch(`${apiBaseUrl()}/api/auth/me`, {
    headers: { Authorization: `Bearer ${bearerToken}` },
    cache: "no-store",
  });
  if (!res.ok) return undefined;

  const { user } = (await res.json()) as { user: ApiUser };
  return {
    token: bearerToken,
    clientId: user.id,
    scopes: [],
    extra: { user },
  };
}

/** Pulls the raw token out of an `Authorization: Bearer <token>` header. */
export function bearerFrom(req: Request): string | undefined {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1]?.trim() || undefined;
}
