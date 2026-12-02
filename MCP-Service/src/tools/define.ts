import type { z } from "zod";
import { logToolCall } from "../lib/log";

/**
 * - read:        no side effects; runs without asking.
 * - write:       creates or changes data; the chat endpoint asks the user first.
 * - destructive: deletes data; asks first, and MCP clients see destructiveHint.
 */
export type ToolKind = "read" | "write" | "destructive";

interface ToolBase<S extends z.ZodObject> {
  name: string;
  title: string;
  description: string;
  input: S;
  kind: ToolKind;
}

/**
 * One tool, defined once and exposed two ways: over MCP (src/mcp/register.ts)
 * and directly to the chat endpoint (src/chat/tools.ts).
 *
 * - auth "public": needs no sign-in. Only for data Auth-REST-API already serves
 *   without a login (the public wishlist, looked up by email).
 * - auth "user": needs the caller's session token from the Authorization header,
 *   never from the model.
 */
export type ToolDef<S extends z.ZodObject = z.ZodObject> = ToolBase<S> &
  (
    | { auth: "public"; run(input: z.infer<S>): Promise<unknown> }
    | { auth: "user"; run(input: z.infer<S>, token: string): Promise<unknown> }
  );

export function defineTool<S extends z.ZodObject>(def: ToolDef<S>): ToolDef<S> {
  return def;
}

export class SignInRequiredError extends Error {
  constructor(toolName: string) {
    super(
      `${toolName} changes or reads private data, so it needs sign-in: send a personal access token (created on the app's Access Tokens page) or a session token as "Authorization: Bearer <token>".`,
    );
  }
}

/** Who is calling a tool, and through which route. Both ids are undefined for anonymous callers. */
export interface ToolCaller {
  token: string | undefined;
  userId: string | undefined;
  via: "mcp" | "chat";
}

/** Runs a tool, enforcing its auth rule, and logs the call (src/lib/log.ts). */
export async function invokeTool(def: ToolDef, input: unknown, caller: ToolCaller): Promise<unknown> {
  const started = Date.now();
  const log = (error?: unknown) =>
    logToolCall({ tool: def.name, via: caller.via, userId: caller.userId, ms: Date.now() - started, error });

  try {
    let result: unknown;
    if (def.auth === "public") {
      result = await def.run(input as never);
    } else {
      if (!caller.token) throw new SignInRequiredError(def.name);
      result = await def.run(input as never, caller.token);
    }
    log();
    return result;
  } catch (error) {
    log(error);
    throw error;
  }
}
