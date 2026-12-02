import type { McpServer } from "@modelcontextprotocol/server";
import { fetchWishlist } from "../../lib/wishlistApi";
import { errorResult, jsonResult, tokenFrom } from "./shared";

export function registerGetWishlistUnpurchased(server: McpServer) {
  server.registerTool(
    "get-wishlist-unpurchased",
    {
      title: "Get unpurchased wishlist items",
      description:
        "Retrieve only the items on the signed-in user's wishlist that have not been purchased yet, with the same fields as get-wishlist. Use this for questions about what the user still wants or what to buy them. The user is identified by the session token in the request's Authorization header, so the tool takes no arguments.",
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
