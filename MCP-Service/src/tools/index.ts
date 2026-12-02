import type { ToolDef } from "./define";
import { todoTools } from "./todos";
import { wishlistTools } from "./wishlist";

export type { ToolDef, ToolKind } from "./define";

/**
 * Every tool this service offers. To add one: define it with defineTool() in a
 * file under src/tools/ and include it here. MCP and the chat endpoint both
 * pick it up.
 */
export function allTools(): ToolDef[] {
  return [...wishlistTools(), ...todoTools()];
}
