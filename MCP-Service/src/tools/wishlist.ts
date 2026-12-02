import { z } from "zod";
import {
  apiRequest,
  fetchPublicWishlist,
  setPublicItemPurchased,
  shareTokenFrom,
  withoutImage,
  type PublicWishlistLookup,
  type WishlistItem,
} from "../lib/api";
import { isScraperConfigured, scrapeProductPage } from "../lib/scraper";
import { defineTool, type ToolDef } from "./define";

const PUBLIC_NOTE =
  "Needs no sign-in: pass either the owner's email or a share link to their wishlist (exactly one).";
const USER_NOTE =
  "Requires sign-in: the user is identified by the session or access token in the request's Authorization header, so never ask for or pass a token.";
const FIELDS =
  "title, description, url, price, priority (0 = low, 1 = medium, 2 = high), quantity and purchased flag";

// Who to look up: an email, or a share link from create-share-link / the app's "Create Link".
const lookupFields = {
  email: z.string().email().optional().describe("Email address of the wishlist's owner."),
  shareLink: z
    .string()
    .min(1)
    .optional()
    .describe("A wishlist share link (https://…/shared-wishlist/…), or just the token at its end."),
};

function toLookup({ email, shareLink }: { email?: string; shareLink?: string }): PublicWishlistLookup {
  if (email && shareLink) throw new Error("Pass either email or shareLink, not both.");
  if (email) return { email };
  if (shareLink) return { shareToken: shareTokenFrom(shareLink) };
  throw new Error("Pass the owner's email or a share link to their wishlist.");
}
const itemId = z.number().int().positive().describe("The item's item_id, from get-wishlist.");
const priority = z
  .union([z.literal(0), z.literal(1), z.literal(2)])
  .describe("0 = low, 1 = medium, 2 = high.");

type ItemResponse = { item: WishlistItem };

function shareUrl(token: string): string | null {
  const appUrl = process.env.APP_URL?.trim().replace(/\/$/, "");
  return appUrl ? `${appUrl}/shared-wishlist/${encodeURIComponent(token)}` : null;
}

// --- Public reads: the same data Auth-REST-API's public wishlist page already serves by email.

export const getWishlist = defineTool({
  name: "get-wishlist",
  title: "Get wishlist",
  description: `Retrieve every item on a user's wishlist, purchased or not, with each item's item_id, ${FIELDS}. ${PUBLIC_NOTE}`,
  input: z.object(lookupFields),
  kind: "read",
  auth: "public",
  async run(input) {
    const { ownerName, items } = await fetchPublicWishlist(toLookup(input));
    return { owner: ownerName, count: items.length, items };
  },
});

export const getWishlistUnpurchased = defineTool({
  name: "get-wishlist-unpurchased",
  title: "Get unpurchased wishlist items",
  description: `Retrieve only the items on a user's wishlist that have not been purchased yet, with the same fields as get-wishlist. Use this for questions about what someone still wants or what to buy them. ${PUBLIC_NOTE}`,
  input: z.object(lookupFields),
  kind: "read",
  auth: "public",
  async run(input) {
    const { ownerName, items } = await fetchPublicWishlist(toLookup(input));
    const unpurchased = items.filter((item) => !item.purchased);
    return { owner: ownerName, count: unpurchased.length, items: unpurchased };
  },
});

export const getWishlistItem = defineTool({
  name: "get-wishlist-item",
  title: "Get one wishlist item",
  description: `Retrieve a single item from a user's wishlist by item_id, with its ${FIELDS}. ${PUBLIC_NOTE}`,
  input: z.object({ ...lookupFields, itemId }),
  kind: "read",
  auth: "public",
  async run({ itemId, ...lookup }) {
    // There is no public by-id endpoint, so look the item up in the public list.
    const { ownerName, items } = await fetchPublicWishlist(toLookup(lookup));
    const item = items.find((i) => i.item_id === itemId);
    if (!item) throw new Error(`Wishlist item ${itemId} not found on ${ownerName}'s wishlist.`);
    return { owner: ownerName, item };
  },
});

// --- Public write: the one change that needs no sign-in, because the app already
// allows it without one. Gift-givers mark what they bought on someone else's list.

export const markWishlistItemPurchased = defineTool({
  name: "mark-wishlist-item-purchased",
  title: "Mark a wishlist item as purchased",
  description: `Mark an item on someone's wishlist as bought, so other gift-givers don't buy it too; purchased: false undoes it. This is the same thing the app's public and shared wishlist pages let anyone do without signing in. Use it when the user says they bought something from another person's list. Look up the item_id with get-wishlist first, using the same email or share link. The wishlist's owner can use update-wishlist-item instead. ${PUBLIC_NOTE}`,
  input: z.object({
    ...lookupFields,
    itemId,
    purchased: z.boolean().optional().describe("Defaults to true. false marks it as not purchased again."),
  }),
  kind: "write",
  auth: "public",
  async run({ itemId, purchased, ...lookup }) {
    const item = await setPublicItemPurchased(toLookup(lookup), itemId, purchased ?? true);
    return { updated: { item_id: item.item_id, title: item.title, purchased: item.purchased } };
  },
});

// --- Signed-in tools: they act as the caller, so they need the session token.

export const createShareLink = defineTool({
  name: "create-share-link",
  title: "Create wishlist share link",
  description: `Create a link to the signed-in user's own wishlist that they can send to friends and family, who can then view it and mark items as purchased without signing in. The link does not expire. ${USER_NOTE}`,
  input: z.object({}),
  kind: "read",
  auth: "user",
  async run(_input, token) {
    const { token: shareToken } = await apiRequest<{ token: string }>(token, "POST", "/api/wishlist/share-link");
    const url = shareUrl(shareToken);
    return url ? { url } : { shareToken, path: `/shared-wishlist/${encodeURIComponent(shareToken)}` };
  },
});

export const addWishlistItem = defineTool({
  name: "add-wishlist-item",
  title: "Add wishlist item",
  description: `Add a new item to the signed-in user's wishlist. Only the title is required. If the user gives a product link and wants the details filled in automatically, use add-item-from-url instead. ${USER_NOTE}`,
  input: z.object({
    title: z.string().min(1).describe("Short name of the item."),
    description: z.string().optional().describe("Optional notes, e.g. size or colour."),
    url: z.string().url().optional().describe("Optional product link."),
    price: z.number().nonnegative().optional().describe("Price in the store's currency."),
    priority: priority.optional().describe("Defaults to 1 (medium)."),
    quantity: z.number().int().min(1).optional().describe("Defaults to 1."),
  }),
  kind: "write",
  auth: "user",
  async run(input, token) {
    const { item } = await apiRequest<ItemResponse>(token, "POST", "/api/wishlist", input);
    return { added: withoutImage(item) };
  },
});

export const updateWishlistItem = defineTool({
  name: "update-wishlist-item",
  title: "Update wishlist item",
  description: `Change fields on an item on the signed-in user's wishlist, for example its priority or price, or mark it as purchased or not purchased. Pass only the fields that change. ${USER_NOTE}`,
  input: z.object({
    itemId,
    title: z.string().min(1).optional(),
    description: z.string().nullable().optional().describe("null clears it."),
    url: z.string().url().nullable().optional().describe("null clears it."),
    price: z.number().nonnegative().optional(),
    priority: priority.optional(),
    quantity: z.number().int().min(1).optional(),
    purchased: z.boolean().optional(),
  }),
  kind: "write",
  auth: "user",
  async run({ itemId, ...changes }, token) {
    const body = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
    if (Object.keys(body).length === 0) throw new Error("Pass at least one field to change.");
    const { item } = await apiRequest<ItemResponse>(token, "PUT", `/api/wishlist/${itemId}`, body);
    return { updated: withoutImage(item) };
  },
});

export const deleteWishlistItem = defineTool({
  name: "delete-wishlist-item",
  title: "Delete wishlist item",
  description: `Permanently delete an item from the signed-in user's wishlist. If someone has already marked the item as purchased, the call is refused until the user confirms and you call again with confirmPurchased: true, because deleting it hides that a gift was bought. ${USER_NOTE}`,
  input: z.object({
    itemId,
    confirmPurchased: z
      .boolean()
      .optional()
      .describe("Set to true only after the user confirms deleting an item already marked as purchased."),
  }),
  kind: "destructive",
  auth: "user",
  async run({ itemId, confirmPurchased }, token) {
    // Mirrors the web UI, which asks for an extra acknowledgement before deleting a purchased item.
    const { item } = await apiRequest<ItemResponse>(token, "GET", `/api/wishlist/${itemId}`);
    if (item.purchased && !confirmPurchased) {
      throw new Error(
        `"${item.title}" has been marked as purchased by someone. Ask the user to confirm, then call again with confirmPurchased: true.`,
      );
    }
    await apiRequest(token, "DELETE", `/api/wishlist/${itemId}`);
    return { deleted: { item_id: item.item_id, title: item.title } };
  },
});

export const addItemFromUrl = defineTool({
  name: "add-item-from-url",
  title: "Add wishlist item from a product link",
  description: `Look up a product page (title, price and image) and add it to the signed-in user's wishlist. If the store blocks the lookup or no title is found, nothing is added: ask the user for the title and price and use add-wishlist-item instead. ${USER_NOTE}`,
  input: z.object({
    url: z.string().url().describe("The product page URL."),
    description: z.string().optional(),
    priority: priority.optional().describe("Defaults to 1 (medium)."),
    quantity: z.number().int().min(1).optional().describe("Defaults to 1."),
  }),
  kind: "write",
  auth: "user",
  async run({ url, ...extra }, token) {
    const scraped = await scrapeProductPage(url);
    if (scraped.blocked) {
      throw new Error(`${new URL(url).hostname} blocked the automatic lookup. Nothing was added.`);
    }
    if (!scraped.title) {
      throw new Error("Couldn't find a product title on that page. Nothing was added.");
    }

    const { item } = await apiRequest<ItemResponse>(token, "POST", "/api/wishlist", {
      title: scraped.title,
      url,
      ...(scraped.price !== null ? { price: scraped.price } : {}),
      ...(scraped.imageBase64 ? { item_image: scraped.imageBase64 } : {}),
      ...extra,
    });
    return { added: withoutImage(item), priceFound: scraped.price !== null, imageFound: !!scraped.imageBase64 };
  },
});

export function wishlistTools(): ToolDef[] {
  const tools: ToolDef[] = [
    getWishlist,
    getWishlistUnpurchased,
    getWishlistItem,
    markWishlistItemPurchased,
    createShareLink,
    addWishlistItem,
    updateWishlistItem,
    deleteWishlistItem,
  ] as ToolDef[];
  // Only offered when URL_SCRAPER_API_URL, SCRAPER_JWT_SECRET and SCRAPER_CLIENT_ID are set.
  if (isScraperConfigured()) tools.push(addItemFromUrl as ToolDef);
  return tools;
}
