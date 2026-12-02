// One line per tool call, for `pm2 logs mcp-service`:
//   [tool] get-todos via=mcp user=4f1c… ok ms=42
//   [tool] get-wishlist via=mcp user=anonymous error="No wishlist found for <email>." ms=18
// Tool arguments are never logged, and email addresses in error messages are
// masked, so the log holds no personal data beyond the user id.
// Set LOG_TOOL_CALLS=false to turn it off.

export interface ToolCallLog {
  tool: string;
  via: "mcp" | "chat";
  userId: string | undefined;
  ms: number;
  error?: unknown;
}

// The address ends in a letter or digit, so punctuation after it ("…@example.com.") stays outside the mask.
const EMAIL = /[^\s@"'<>]+@[^\s@"'<>]+\.[A-Za-z0-9-]+/g;

function enabled(): boolean {
  return process.env.LOG_TOOL_CALLS?.trim().toLowerCase() !== "false";
}

export function formatToolCall({ tool, via, userId, ms, error }: ToolCallLog): string {
  const outcome =
    error === undefined
      ? "ok"
      : `error=${JSON.stringify((error instanceof Error ? error.message : String(error)).replace(EMAIL, "<email>"))}`;
  return `[tool] ${tool} via=${via} user=${userId ?? "anonymous"} ${outcome} ms=${ms}`;
}

export function logToolCall(entry: ToolCallLog): void {
  if (enabled()) console.log(formatToolCall(entry));
}
