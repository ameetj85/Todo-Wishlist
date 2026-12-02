import type { McpServer } from "@modelcontextprotocol/server";
import { fetchWishlist } from "../../lib/wishlistApi";
import { errorResult, jsonResult, tokenFrom } from "./shared";

export function registerGetWishlistUnpurchased(server: McpServer) {
  server.registerTool(
    "get-wishlist-unpurchased",
    {
      title: "Get unpurchased wishlist items",
      description:
        "this tool will retrieve the unpurchased items from a user's wishlist. A jwt token is expected to be passed in, and based on its values will retrieve a wishlist",
      annotations: { readOnlyHint: true },
    },
    async (ctx) => {
      try {
        // Auth-REST-API has no purchased filter, so filter here.
        const items = (await fetchWishlist(tokenFrom(ctx))).filter((item) => !item.purchased);
        return jsonResult({ count: items.length, items });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
