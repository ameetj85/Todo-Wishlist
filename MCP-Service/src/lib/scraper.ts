import { createHmac } from "node:crypto";

// Client for the URL scraper API that Auth-FrontEnd already uses for "Extract Information"
// (see Auth-FrontEnd/src/lib/scraper-api.ts). Same contract: POST /scrape { url } with a
// short-lived HS256 JWT carrying a client_id claim.

const TOKEN_TTL_SECONDS = 5 * 60;
const REQUEST_TIMEOUT_MS = 60_000;

export interface ScrapedItem {
  title: string | null;
  price: number | null;
  /** WebP image, base64-encoded. */
  imageBase64: string | null;
  /** The site answered with a bot-check page. */
  blocked: boolean;
}

export function isScraperConfigured(): boolean {
  return Boolean(
    process.env.URL_SCRAPER_API_URL?.trim() &&
      process.env.SCRAPER_JWT_SECRET?.trim() &&
      process.env.SCRAPER_CLIENT_ID?.trim(),
  );
}

function base64UrlJson(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function createScraperToken(): string {
  const secret = process.env.SCRAPER_JWT_SECRET!.trim();
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${base64UrlJson({ alg: "HS256", typ: "JWT" })}.${base64UrlJson({
    client_id: process.env.SCRAPER_CLIENT_ID!.trim(),
    iat: now,
    exp: now + TOKEN_TTL_SECONDS,
  })}`;
  const signature = createHmac("sha256", secret).update(unsigned).digest("base64url");
  return `${unsigned}.${signature}`;
}

export async function scrapeProductPage(url: string): Promise<ScrapedItem> {
  if (!isScraperConfigured()) throw new Error("The URL scraper API is not configured.");

  const baseUrl = process.env.URL_SCRAPER_API_URL!.trim().replace(/\/$/, "");
  const res = await fetch(`${baseUrl}/scrape`, {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${createScraperToken()}` },
    body: JSON.stringify({ url }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  // 502 means the site only returned a bot-check page.
  if (res.status === 502) return { title: null, price: null, imageBase64: null, blocked: true };

  const body = (await res.json().catch(() => null)) as
    | { title?: string | null; price?: number | null; image?: string | null; error?: string }
    | null;
  if (!res.ok || !body) {
    throw new Error(`Scraper API responded ${res.status}: ${body?.error ?? "no body"}`);
  }

  return {
    title: body.title?.trim() || null,
    price: typeof body.price === "number" ? body.price : null,
    imageBase64: body.image ?? null,
    blocked: false,
  };
}
