import type { McpServer } from "@modelcontextprotocol/server";
import { fetchWishlist } from "../../lib/wishlistApi";
import { errorResult, jsonResult, tokenFrom } from "./shared";

export function registerGetWishlist(server: McpServer) {
  server.registerTool(
    "get-wishlist",
    {
      title: "Get wishlist",
      description:
        "Retrieve every item on the signed-in user's wishlist, purchased or not, with each item's title, description, url, price, priority (0 = low, 1 = medium, 2 = high), quantity and purchased flag. The user is identified by the session token in the request's Authorization header, so the tool takes no arguments.",
      annotations: { readOnlyHint: true },
    },
    async (ctx) => {
      try {
        const items = await fetchWishlist(tokenFrom(ctx));
        return jsonResult({ count: items.length, items });
      } catch (err) {
        return errorResult(err);
      }
    },
  );
}
