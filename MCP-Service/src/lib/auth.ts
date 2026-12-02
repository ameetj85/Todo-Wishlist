import { createHash } from "node:crypto";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { apiBaseUrl } from "./api";

export interface ApiUser {
  id: string;
  email: string;
  name: string;
  isVerified: boolean;
  isAdmin?: boolean;
}

// One chat turn makes several MCP requests, and each would otherwise call /api/auth/me.
// Successful checks are remembered briefly. Trade-off: a token revoked by logout keeps
// working here for up to the TTL.
const CACHE_TTL_MS = Number(process.env.AUTH_CACHE_TTL_MS ?? 60_000);
const CACHE_MAX_ENTRIES = 1000;
const cache = new Map<string, { info: AuthInfo; expiresAt: number }>();

function cacheKey(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Test hook. */
export function clearAuthCache() {
  cache.clear();
}

/**
 * Verifies a bearer token. Auth-REST-API issues opaque, database-backed session
 * tokens (not JWTs), so the only way to validate one is to ask the API:
 * GET /api/auth/me returns the user for a live session and 401 otherwise.
 */
export async function verifyToken(_req: Request | undefined, bearerToken?: string): Promise<AuthInfo | undefined> {
  if (!bearerToken) return undefined;

  const key = cacheKey(bearerToken);
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.info;
  cache.delete(key);

  const res = await fetch(`${apiBaseUrl()}/api/auth/me`, {
    headers: { Authorization: `Bearer ${bearerToken}` },
    cache: "no-store",
  });
  if (!res.ok) return undefined;

  const { user } = (await res.json()) as { user: ApiUser };
  const info: AuthInfo = { token: bearerToken, clientId: user.id, scopes: [], extra: { user } };

  if (CACHE_TTL_MS > 0) {
    if (cache.size >= CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value!);
    cache.set(key, { info, expiresAt: Date.now() + CACHE_TTL_MS });
  }
  return info;
}

/** Pulls the raw token out of an `Authorization: Bearer <token>` header. */
export function bearerFrom(req: Request): string | undefined {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1]?.trim() || undefined;
}
