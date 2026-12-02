import type { McpServer } from "@modelcontextprotocol/server";
import { registerGetWishlist } from "./getWishlist";
import { registerGetWishlistUnpurchased } from "./getWishlistUnpurchased";

// Add new tools here: one file per tool, one register call per tool.
export function registerTools(server: McpServer) {
  registerGetWishlist(server);
  registerGetWishlistUnpurchased(server);
}
