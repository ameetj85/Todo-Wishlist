// Thin client for Auth-REST-API's wishlist endpoints.
// The caller's session token is forwarded as-is; Auth-REST-API validates it.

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

export class WishlistApiError extends Error {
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

/** Fetch the signed-in user's wishlist. Images are dropped: base64 blobs would flood the model's context. */
export async function fetchWishlist(token: string): Promise<WishlistItem[]> {
  const res = await fetch(`${apiBaseUrl()}/api/wishlist`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });

  if (res.status === 401) {
    throw new WishlistApiError("Session is invalid or expired. Please sign in again.", 401);
  }
  if (!res.ok) {
    throw new WishlistApiError(`Wishlist API returned ${res.status}`, res.status);
  }

  const body = (await res.json()) as { items: (WishlistItem & { item_image?: unknown })[] };
  return body.items.map(({ item_image: _image, ...item }) => item);
}
