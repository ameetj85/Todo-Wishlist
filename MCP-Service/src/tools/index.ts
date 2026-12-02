import type { ToolDef } from "./define";
import { todoTools } from "./todos";
import { wishlistTools } from "./wishlist";

export { invokeTool, SignInRequiredError } from "./define";
export type { ToolCaller, ToolDef, ToolKind } from "./define";

/**
 * Every tool this service offers. To add one: define it with defineTool() in a
 * file under src/tools/ and include it here. MCP and the chat endpoint both
 * pick it up. Use auth "public" only for data Auth-REST-API already serves
 * without a login; anything that changes data or reads private data is "user".
 */
export function allTools(): ToolDef[] {
  return [...wishlistTools(), ...todoTools()];
}

/** The tools an anonymous caller may use (and is shown). */
export function publicTools(): ToolDef[] {
  return allTools().filter((def) => def.auth === "public");
}
