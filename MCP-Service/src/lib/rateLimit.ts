import { createHash } from "node:crypto";
import { bearerFrom } from "./auth";

// Fixed-window, in-memory rate limiter. Fine for a single pm2 process; a cluster
// would need a shared store.

interface Window {
  count: number;
  resetAt: number;
}

export interface RateLimiter {
  /** Returns a 429 Response when the caller is over the limit, otherwise undefined. */
  check(req: Request): Response | undefined;
}

export type KeyFn = (req: Request) => string;

/**
 * The client's IP. Behind nginx this is X-Forwarded-For, which the nginx config
 * in DEPLOYMENT.md sets from $remote_addr so a client can't fake it. Locally,
 * with no proxy, every caller shares one "unknown" bucket.
 */
export const byIp: KeyFn = (req) =>
  "ip:" + (req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown");

/** The session or access token when one is sent (hashed, never stored raw), otherwise the IP. */
export const byCaller: KeyFn = (req) => {
  const token = bearerFrom(req);
  return token ? "t:" + createHash("sha256").update(token).digest("hex") : byIp(req);
};

export function createRateLimiter(limitPerMinute: number, keyFn: KeyFn = byCaller, windowMs = 60_000): RateLimiter {
  const windows = new Map<string, Window>();

  return {
    check(req) {
      const now = Date.now();
      const key = keyFn(req);
      let w = windows.get(key);
      if (!w || w.resetAt <= now) {
        // Opportunistic cleanup so the map can't grow without bound.
        if (windows.size > 10_000) {
          for (const [k, v] of windows) if (v.resetAt <= now) windows.delete(k);
        }
        w = { count: 0, resetAt: now + windowMs };
        windows.set(key, w);
      }
      w.count += 1;
      if (w.count <= limitPerMinute) return undefined;

      const retryAfter = Math.ceil((w.resetAt - now) / 1000);
      return Response.json(
        { error: "Too many requests" },
        { status: 429, headers: { "Retry-After": String(retryAfter) } },
      );
    },
  };
}

function envLimit(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * The limits for /mcp, checked in this order:
 * 1. Per IP, every request (MCP_IP_RATE_LIMIT_PER_MIN, default 300). Stops one
 *    client from rotating made-up tokens to dodge the per-token limit, each of
 *    which would cost an Auth-REST-API lookup.
 * 2. Anonymous requests, per IP (MCP_ANON_RATE_LIMIT_PER_MIN, default 30). The
 *    public tools can look up any wishlist by email, so scanning is kept slow.
 * 3. Requests with a token, per token (MCP_RATE_LIMIT_PER_MIN, default 120).
 */
export function createMcpRateLimits(): RateLimiter {
  const perIp = createRateLimiter(envLimit("MCP_IP_RATE_LIMIT_PER_MIN", 300), byIp);
  const anonymous = createRateLimiter(envLimit("MCP_ANON_RATE_LIMIT_PER_MIN", 30), byIp);
  const signedIn = createRateLimiter(envLimit("MCP_RATE_LIMIT_PER_MIN", 120), byCaller);

  return {
    check(req) {
      return perIp.check(req) ?? (bearerFrom(req) ? signedIn : anonymous).check(req);
    },
  };
}
