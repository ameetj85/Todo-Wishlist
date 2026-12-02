import { anthropic } from "@ai-sdk/anthropic";
import { createMCPClient } from "@ai-sdk/mcp";
import { convertToModelMessages, stepCountIs, streamText, type UIMessage } from "ai";
import { bearerFrom } from "../../../src/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MODEL = process.env.ANTHROPIC_MODEL ?? "claude-opus-5-5";
const MCP_URL = process.env.MCP_SELF_URL ?? `http://localhost:${process.env.PORT ?? 3100}/mcp`;

const INSTRUCTIONS =
  "You help the signed-in user with questions about their own wishlist. " +
  "Use the wishlist tools to look up items rather than guessing. " +
  "Priority values are 0 = low, 1 = medium, 2 = high. Keep answers short.";

export async function POST(req: Request) {
  const token = bearerFrom(req);
  if (!token) {
    return Response.json({ error: "Missing Authorization: Bearer <token>" }, { status: 401 });
  }

  const { messages } = (await req.json()) as { messages: UIMessage[] };

  // Connect to our own MCP endpoint, forwarding the caller's token in the header.
  // The token stays out of the model's context: tools read it from the HTTP request.
  let mcp;
  try {
    mcp = await createMCPClient({
      transport: { type: "http", url: MCP_URL, headers: { Authorization: `Bearer ${token}` } },
    });
  } catch {
    return Response.json({ error: "Unauthorized or MCP server unavailable" }, { status: 401 });
  }

  const close = () => mcp.close().catch(() => {});

  const result = streamText({
    model: anthropic(MODEL),
    instructions: INSTRUCTIONS,
    messages: await convertToModelMessages(messages),
    tools: await mcp.tools(),
    stopWhen: stepCountIs(5),
    onFinish: close,
    onError: close,
  });

  return result.toUIMessageStreamResponse();
}
