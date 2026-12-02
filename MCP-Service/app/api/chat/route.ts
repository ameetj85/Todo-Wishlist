import { anthropic } from "@ai-sdk/anthropic";
import type { UIMessage } from "ai";
import { streamChat } from "../../../src/chat/stream";
import { bearerFrom, verifyToken, type ApiUser } from "../../../src/lib/auth";
import { createRateLimiter } from "../../../src/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MODEL = process.env.ANTHROPIC_MODEL ?? "claude-opus-5-5";

// Each chat turn costs Anthropic tokens, so this is stricter than the MCP limit.
const limiter = createRateLimiter(Number(process.env.CHAT_RATE_LIMIT_PER_MIN ?? 20));

export async function POST(req: Request) {
  const limited = limiter.check(req);
  if (limited) return limited;

  // Chat stays sign-in only: it spends Anthropic tokens and can change data.
  const token = bearerFrom(req);
  const auth = token ? await verifyToken(req, token) : undefined;
  if (!token || !auth) {
    return Response.json({ error: "Missing or invalid Authorization: Bearer <token>" }, { status: 401 });
  }
  const user = auth.extra?.user as ApiUser;

  const { messages } = (await req.json()) as { messages: UIMessage[] };
  const result = await streamChat({ model: anthropic(MODEL), token, userId: user.id, userEmail: user.email, messages });
  return result.toUIMessageStreamResponse({ originalMessages: messages });
}
