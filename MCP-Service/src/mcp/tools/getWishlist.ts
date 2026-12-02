import type { McpServer } from "@modelcontextprotocol/server";
import { fetchWishlist } from "../../lib/wishlistApi";
import { errorResult, jsonResult, tokenFrom } from "./shared";

export function registerGetWishlist(server: McpServer) {
  server.registerTool(
    "get-wishlist",
    {
      title: "Get wishlist",
      description:
        "retrieve the description for a user's wishlist. This tool expects a jwt token to be passed in, and based on its values will retrieve a wishlist",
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
