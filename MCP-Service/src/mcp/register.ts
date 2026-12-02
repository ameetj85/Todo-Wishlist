import type { CallToolResult, McpServer, ServerContext } from "@modelcontextprotocol/server";
import { allTools, invokeTool, type ToolDef } from "../tools";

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

/**
 * Exposes every tool in src/tools over MCP. The endpoint accepts anonymous
 * requests so public tools work from any chat client; tools with auth "user"
 * refuse to run unless withMcpAuth verified a session token.
 */
export function registerTools(server: McpServer) {
  for (const def of allTools()) {
    server.registerTool(
      def.name,
      { title: def.title, description: def.description, inputSchema: def.input, annotations: annotationsFor(def) },
      async (args: unknown, ctx: ServerContext) => {
        try {
          return textResult(await invokeTool(def, args, ctx.http?.authInfo?.token));
        } catch (err) {
          return errorResult(err);
        }
      },
    );
  }
}
