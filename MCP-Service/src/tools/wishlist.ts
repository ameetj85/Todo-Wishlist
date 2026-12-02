import { z } from "zod";
import { apiRequest, withoutImage, type WishlistItem } from "../lib/api";
import { isScraperConfigured, scrapeProductPage } from "../lib/scraper";
import { defineTool, type ToolDef } from "./define";

const AUTH_NOTE =
  "The user is identified by the session token in the request's Authorization header, so never ask for or pass a token.";
const FIELDS =
  "title, description, url, price, priority (0 = low, 1 = medium, 2 = high), quantity and purchased flag";

const itemId = z.number().int().positive().describe("The item's item_id, from get-wishlist.");
const priority = z
  .union([z.literal(0), z.literal(1), z.literal(2)])
  .describe("0 = low, 1 = medium, 2 = high.");

type ItemResponse = { item: WishlistItem };

async function listItems(token: string): Promise<WishlistItem[]> {
  const { items } = await apiRequest<{ items: WishlistItem[] }>(token, "GET", "/api/wishlist");
  return items.map(withoutImage);
}

function shareUrl(token: string): string | null {
  const appUrl = process.env.APP_URL?.trim().replace(/\/$/, "");
  return appUrl ? `${appUrl}/shared-wishlist/${encodeURIComponent(token)}` : null;
}

export const getWishlist = defineTool({
  name: "get-wishlist",
  title: "Get wishlist",
  description: `Retrieve every item on the signed-in user's wishlist, purchased or not, with each item's item_id, ${FIELDS}. ${AUTH_NOTE}`,
  input: z.object({}),
  kind: "read",
  async run(_input, token) {
    const items = await listItems(token);
    return { count: items.length, items };
  },
});

export const getWishlistUnpurchased = defineTool({
  name: "get-wishlist-unpurchased",
  title: "Get unpurchased wishlist items",
  description: `Retrieve only the items on the signed-in user's wishlist that have not been purchased yet, with the same fields as get-wishlist. Use this for questions about what the user still wants or what to buy them. ${AUTH_NOTE}`,
  input: z.object({}),
  kind: "read",
  async run(_input, token) {
    // Auth-REST-API has no purchased filter, so filter here.
    const items = (await listItems(token)).filter((item) => !item.purchased);
    return { count: items.length, items };
  },
});

export const getWishlistItem = defineTool({
  name: "get-wishlist-item",
  title: "Get one wishlist item",
  description: `Retrieve a single wishlist item by item_id, with its ${FIELDS}. ${AUTH_NOTE}`,
  input: z.object({ itemId }),
  kind: "read",
  async run({ itemId }, token) {
    const { item } = await apiRequest<ItemResponse>(token, "GET", `/api/wishlist/${itemId}`);
    return { item: withoutImage(item) };
  },
});

export const createShareLink = defineTool({
  name: "create-share-link",
  title: "Create wishlist share link",
  description: `Create a link the user can send to friends and family so they can view the wishlist and mark items as purchased, without signing in. The link does not expire. ${AUTH_NOTE}`,
  input: z.object({}),
  kind: "read",
  async run(_input, token) {
    const { token: shareToken } = await apiRequest<{ token: string }>(token, "POST", "/api/wishlist/share-link");
    const url = shareUrl(shareToken);
    return url ? { url } : { shareToken, path: `/shared-wishlist/${encodeURIComponent(shareToken)}` };
  },
});

export const addWishlistItem = defineTool({
  name: "add-wishlist-item",
  title: "Add wishlist item",
  description: `Add a new item to the signed-in user's wishlist. Only the title is required. If the user gives a product link and wants the details filled in automatically, use add-item-from-url instead. ${AUTH_NOTE}`,
  input: z.object({
    title: z.string().min(1).describe("Short name of the item."),
    description: z.string().optional().describe("Optional notes, e.g. size or colour."),
    url: z.string().url().optional().describe("Optional product link."),
    price: z.number().nonnegative().optional().describe("Price in the store's currency."),
    priority: priority.optional().describe("Defaults to 1 (medium)."),
    quantity: z.number().int().min(1).optional().describe("Defaults to 1."),
  }),
  kind: "write",
  async run(input, token) {
    const { item } = await apiRequest<ItemResponse>(token, "POST", "/api/wishlist", input);
    return { added: withoutImage(item) };
  },
});

export const updateWishlistItem = defineTool({
  name: "update-wishlist-item",
  title: "Update wishlist item",
  description: `Change fields on an existing wishlist item, for example its priority or price, or mark it as purchased or not purchased. Pass only the fields that change. ${AUTH_NOTE}`,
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
  description: `Permanently delete an item from the signed-in user's wishlist. If someone has already marked the item as purchased, the call is refused until the user confirms and you call again with confirmPurchased: true, because deleting it hides that a gift was bought. ${AUTH_NOTE}`,
  input: z.object({
    itemId,
    confirmPurchased: z
      .boolean()
      .optional()
      .describe("Set to true only after the user confirms deleting an item already marked as purchased."),
  }),
  kind: "destructive",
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
  description: `Look up a product page (title, price and image) and add it to the signed-in user's wishlist. If the store blocks the lookup or no title is found, nothing is added: ask the user for the title and price and use add-wishlist-item instead. ${AUTH_NOTE}`,
  input: z.object({
    url: z.string().url().describe("The product page URL."),
    description: z.string().optional(),
    priority: priority.optional().describe("Defaults to 1 (medium)."),
    quantity: z.number().int().min(1).optional().describe("Defaults to 1."),
  }),
  kind: "write",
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
    createShareLink,
    addWishlistItem,
    updateWishlistItem,
    deleteWishlistItem,
  ] as ToolDef[];
  // Only offered when URL_SCRAPER_API_URL, SCRAPER_JWT_SECRET and SCRAPER_CLIENT_ID are set.
  if (isScraperConfigured()) tools.push(addItemFromUrl as ToolDef);
  return tools;
}
