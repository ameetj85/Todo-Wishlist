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
    throw new ApiError("Session is invalid or expired. Please sign in again.", 401);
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

/**
 * Reads a wishlist by its owner's email through Auth-REST-API's public endpoint,
 * the same one the app's public wishlist page uses. No token is sent.
 */
export async function fetchPublicWishlist(email: string): Promise<PublicWishlist> {
  const res = await fetch(`${apiBaseUrl()}/api/wishlist/public/by-email?email=${encodeURIComponent(email)}`, {
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as
    | { found?: boolean; user?: { name: string } | null; items?: WishlistItem[]; error?: string }
    | null;
  if (!res.ok) throw new ApiError(json?.error ?? `API returned ${res.status}`, res.status);
  if (!json?.found || !json.user) throw new ApiError(`No wishlist found for ${email}.`, 404);
  return { ownerName: json.user.name, items: (json.items ?? []).map(withoutImage) };
}

/** Drops item_image: base64 blobs would flood the model's context. */
export function withoutImage(item: WishlistItem & { item_image?: unknown }): WishlistItem {
  const { item_image: _image, ...rest } = item;
  return rest;
}
