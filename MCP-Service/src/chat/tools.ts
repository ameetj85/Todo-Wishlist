import { tool, type ToolSet } from "ai";
import { allTools, invokeTool } from "../tools";

/**
 * The same tools MCP exposes, wired straight to their functions for the chat
 * endpoint, which runs in the same process and so doesn't need an HTTP hop.
 * The caller's token is bound in a closure; the model never sees it.
 */
export function buildChatTools(token: string, userId: string): ToolSet {
  return Object.fromEntries(
    allTools().map((def) => [
      def.name,
      tool({
        description: def.description,
        inputSchema: def.input,
        execute: (input: unknown) => invokeTool(def, input, { token, userId, via: "chat" }),
      }),
    ]),
  );
}

/** Write and destructive tools pause for the user's approval before they run. */
export function chatToolApproval(): Record<string, "user-approval"> {
  return Object.fromEntries(
    allTools()
      .filter((def) => def.kind !== "read")
      .map((def) => [def.name, "user-approval" as const]),
  );
}
