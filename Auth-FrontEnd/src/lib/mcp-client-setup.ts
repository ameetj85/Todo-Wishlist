// Ready-to-paste MCP client setup shown on the Access Tokens page right after a
// token is created. See MCP-Service/README.md, "Connecting a client with a
// personal access token" and "Connecting Claude Desktop".

export type ClientKind = "claude-desktop" | "claude-code";

export const CLIENT_LABELS: Record<ClientKind, string> = {
  "claude-desktop": "Claude Desktop",
  "claude-code": "Claude Code",
};

export function claudeCodeCommand(mcpUrl: string, token: string): string {
  return `claude mcp add --transport http wishlist ${mcpUrl} --header "Authorization: Bearer ${token}"`;
}

/**
 * A claude_desktop_config.json entry that bridges to MCP-Service through mcp-remote.
 * The header is written as "Authorization:${AUTH_HEADER}" with no space, and the
 * token goes in env, because Claude Desktop on Windows doesn't escape spaces in args.
 */
export function claudeDesktopConfig(mcpUrl: string, token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        wishlist: {
          command: "npx",
          args: ["-y", "mcp-remote", mcpUrl, "--header", "Authorization:${AUTH_HEADER}"],
          env: { AUTH_HEADER: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
}

export function clientSetupSnippet(kind: ClientKind, mcpUrl: string, token: string): string {
  return kind === "claude-desktop" ? claudeDesktopConfig(mcpUrl, token) : claudeCodeCommand(mcpUrl, token);
}
