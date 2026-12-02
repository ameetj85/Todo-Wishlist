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

/** Keys by session token when present, otherwise by client IP. */
function callerKey(req: Request): string {
  const token = bearerFrom(req);
  if (token) return "t:" + createHash("sha256").update(token).digest("hex");
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
  return "ip:" + ip;
}

export function createRateLimiter(limitPerMinute: number, windowMs = 60_000): RateLimiter {
  const windows = new Map<string, Window>();

  return {
    check(req) {
      const now = Date.now();
      const key = callerKey(req);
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
