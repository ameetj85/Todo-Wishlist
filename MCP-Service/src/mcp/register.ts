import type { CallToolResult, McpServer, ServerContext } from "@modelcontextprotocol/server";
import { allTools, invokeTool, publicTools, type ToolDef } from "../tools";

function textResult(data: unknown): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function errorResult(err: unknown): CallToolResult {
  const message = err instanceof Error ? err.message : "Unexpected error";
  return { isError: true, content: [{ type: "text", text: message }] };
}

function annotationsFor(def: ToolDef) {
  return {
    readOnlyHint: def.kind === "read",
    destructiveHint: def.kind === "destructive",
    openWorldHint: false,
  };
}

function register(server: McpServer, tools: ToolDef[]) {
  for (const def of tools) {
    server.registerTool(
      def.name,
      { title: def.title, description: def.description, inputSchema: def.input, annotations: annotationsFor(def) },
      async (args: unknown, ctx: ServerContext) => {
        const auth = ctx.http?.authInfo;
        try {
          return textResult(
            await invokeTool(def, args, { token: auth?.token, userId: auth?.clientId, via: "mcp" }),
          );
        } catch (err) {
          return errorResult(err);
        }
      },
    );
  }
}

/**
 * Signed-in callers see every tool. Protected tools still refuse to run
 * without a verified token (invokeTool), as a second line of defence.
 */
export function registerAllTools(server: McpServer) {
  register(server, allTools());
}

/**
 * Anonymous callers only see the public tools, so a client without a token
 * isn't offered tools that would refuse to run.
 */
export function registerPublicTools(server: McpServer) {
  register(server, publicTools());
}
