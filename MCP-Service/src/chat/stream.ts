import { convertToModelMessages, stepCountIs, streamText, type LanguageModel, type UIMessage } from "ai";
import { buildChatTools, chatToolApproval } from "./tools";

export const CHAT_INSTRUCTIONS = [
  "You help the signed-in user with their own wishlist and todos.",
  "Use the tools to look things up rather than guessing, and look up item_id or todo_id values before changing anything.",
  "Wishlist priority values are 0 = low, 1 = medium, 2 = high.",
  "Adding, changing, completing or deleting anything asks the user for approval first; if they deny it, accept that and don't retry.",
  "Keep answers short.",
].join(" ");

/** The chat turn, separated from the route so tests can drive it with a mock model. */
export async function streamChat({
  model,
  token,
  messages,
}: {
  model: LanguageModel;
  token: string;
  messages: UIMessage[];
}) {
  return streamText({
    model,
    instructions: CHAT_INSTRUCTIONS,
    messages: await convertToModelMessages(messages),
    tools: buildChatTools(token),
    toolApproval: chatToolApproval(),
    stopWhen: stepCountIs(8),
  });
}
