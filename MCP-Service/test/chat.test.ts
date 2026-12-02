import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { OWNER_EMAIL, startMockApi, VALID_TOKEN } from "./helpers";

let api: Awaited<ReturnType<typeof startMockApi>>;

before(async () => {
  api = await startMockApi();
  process.env.API_BASE_URL = api.url;
});
after(() => api?.close());

/** A model that calls one tool on its first step and then says "done". */
function modelCalling(toolName: string, input: Record<string, unknown>) {
  const usage = {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  };
  let step = 0;
  return new MockLanguageModelV4({
    doStream: async () => {
      step++;
      const parts =
        step === 1
          ? [
              { type: "tool-call", toolCallId: "call-1", toolName, input: JSON.stringify(input) },
              { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage },
            ]
          : [
              { type: "text-start", id: "t" },
              { type: "text-delta", id: "t", delta: "done" },
              { type: "text-end", id: "t" },
              { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage },
            ];
      return { stream: convertArrayToReadableStream(parts as never[]) };
    },
  });
}

const userAsks = [{ id: "1", role: "user" as const, parts: [{ type: "text" as const, text: "hi" }] }];

test("a read tool runs without approval", async () => {
  const { streamChat } = await import("../src/chat/stream");
  const model = modelCalling("get-wishlist", { email: OWNER_EMAIL });
  const result = await streamChat({ model, token: VALID_TOKEN, userId: "u1", userEmail: OWNER_EMAIL, messages: userAsks });
  const steps = await result.steps;
  const toolResult = steps[0].content.find((p) => p.type === "tool-result");
  assert.ok(toolResult, "get-wishlist should have executed");
  assert.equal(await result.text, "done");
  // The model is told the user's email so it can look up their own wishlist.
  assert.match(JSON.stringify(model.doStreamCalls[0].prompt), new RegExp(`email is ${OWNER_EMAIL}`));
});

test("a write tool pauses for approval and does not run", async () => {
  const { streamChat } = await import("../src/chat/stream");
  const before = api.state.items.length;
  const result = await streamChat({
    model: modelCalling("add-wishlist-item", { title: "Sneaky item" }),
    token: VALID_TOKEN,
    userId: "u1",
    userEmail: OWNER_EMAIL,
    messages: userAsks,
  });
  const steps = await result.steps;
  const content = steps.flatMap((s) => s.content);
  assert.ok(content.some((p) => p.type === "tool-approval-request"), "expected an approval request");
  assert.ok(!content.some((p) => p.type === "tool-result"), "the tool must not have run");
  assert.equal(api.state.items.length, before, "nothing should be added before approval");
});
