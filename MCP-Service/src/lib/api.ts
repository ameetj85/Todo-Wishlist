// Thin client for Auth-REST-API. The caller's session token is forwarded as-is;
// Auth-REST-API validates it and scopes every query to that user.

export interface WishlistItem {
  item_id: number;
  userid: string;
  title: string;
  description: string | null;
  url: string | null;
  price: number;
  priority: number; // 0 = low, 1 = medium, 2 = high
  quantity: number;
  purchased: boolean;
  sequence: number;
  created_date: string;
}

export interface Todo {
  todo_id: number;
  user_id: string;
  name: string;
  description: string;
  due_date: string | null;
  remind_me: boolean;
  reminder_date: string | null;
  reminder_sent: boolean;
  created_date: string;
  category: string;
  completed: boolean;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function apiBaseUrl(): string {
  return (process.env.API_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

/** Calls Auth-REST-API as the token's user. Throws ApiError with the API's own error message. */
export async function apiRequest<T>(
  token: string,
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await fetch(`${apiBaseUrl()}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });

  if (res.status === 401) {
    throw new ApiError("The session or access token is invalid, expired or revoked. Sign in again or create a new access token.", 401);
  }

  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) {
    throw new ApiError(json?.error ?? `API returned ${res.status}`, res.status);
  }
  return json as T;
}

export interface PublicWishlist {
  ownerName: string;
  items: WishlistItem[];
}

export type PublicWishlistLookup = { email: string } | { shareToken: string };

/**
 * Pulls the token out of a share link. Accepts the full link the app gives out
 * (https://…/shared-wishlist/<token>) or just the token.
 */
export function shareTokenFrom(shareLink: string): string {
  const trimmed = shareLink.trim();
  const match = /\/shared-wishlist\/([^/?#\s]+)/.exec(trimmed);
  const token = match ? match[1] : trimmed;
  try {
    return decodeURIComponent(token);
  } catch {
    return token;
  }
}

/**
 * Reads a wishlist through Auth-REST-API's public endpoints, the ones the app's
 * public and shared wishlist pages use: by the owner's email, or by a share
 * link's token. No session token is sent.
 */
export async function fetchPublicWishlist(lookup: PublicWishlistLookup): Promise<PublicWishlist> {
  const query =
    "email" in lookup
      ? `by-email?email=${encodeURIComponent(lookup.email)}`
      : `by-token?token=${encodeURIComponent(lookup.shareToken)}`;
  const res = await fetch(`${apiBaseUrl()}/api/wishlist/public/${query}`, { cache: "no-store" });
  const json = (await res.json().catch(() => null)) as
    | { found?: boolean; user?: { name: string } | null; items?: WishlistItem[]; error?: string }
    | null;
  if (!res.ok) throw new ApiError(json?.error ?? `API returned ${res.status}`, res.status);
  if (!json?.found || !json.user) {
    throw new ApiError(
      "email" in lookup ? `No wishlist found for ${lookup.email}.` : "No wishlist found for that share link.",
      404,
    );
  }
  return { ownerName: json.user.name, items: (json.items ?? []).map(withoutImage) };
}

/**
 * Marks an item on someone's wishlist as purchased (or not) through Auth-REST-API's
 * public endpoints, the ones the app's public and shared wishlist pages use for
 * gift-givers. No session token is sent.
 */
export async function setPublicItemPurchased(
  lookup: PublicWishlistLookup,
  itemId: number,
  purchased: boolean,
): Promise<WishlistItem> {
  const [path, body] =
    "email" in lookup
      ? ["/api/wishlist/public/purchased", { email: lookup.email, item_id: itemId, purchased }]
      : ["/api/wishlist/public/by-token/purchased", { token: lookup.shareToken, item_id: itemId, purchased }];
  const res = await fetch(`${apiBaseUrl()}${path}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as { item?: WishlistItem; error?: string } | null;
  if (!res.ok || !json?.item) throw new ApiError(json?.error ?? `API returned ${res.status}`, res.status);
  return withoutImage(json.item);
}

/** Drops item_image: base64 blobs would flood the model's context. */
export function withoutImage(item: WishlistItem & { item_image?: unknown }): WishlistItem {
  const { item_image: _image, ...rest } = item;
  return rest;
}
