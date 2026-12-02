import type { z } from "zod";

/**
 * - read:        no side effects; runs without asking.
 * - write:       creates or changes data; the chat endpoint asks the user first.
 * - destructive: deletes data; asks first, and MCP clients see destructiveHint.
 */
export type ToolKind = "read" | "write" | "destructive";

/**
 * One tool, defined once and exposed two ways: over MCP (src/mcp/register.ts)
 * and directly to the chat endpoint (src/chat/tools.ts).
 */
export interface ToolDef<S extends z.ZodObject = z.ZodObject> {
  name: string;
  title: string;
  description: string;
  input: S;
  kind: ToolKind;
  /** `token` is the caller's session token, taken from the Authorization header, never from the model. */
  run(input: z.infer<S>, token: string): Promise<unknown>;
}

export function defineTool<S extends z.ZodObject>(def: ToolDef<S>): ToolDef<S> {
  return def;
}
