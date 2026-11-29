import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatCompletionChunk, ChatCompletionParams, Wllama } from "@wllama/wllama";
import { GradingSlot, InvalidLocalOutput, loadOptions, type LocalRequest } from "../src/local/engine";
import { getLocalStatus } from "../src/local/device";
import { modelURL, localModel } from "../src/local/model";

type Call = ChatCompletionParams & { onData(chunk: ChatCompletionChunk): void };
function stub() {
  let text = '{"verdict":"correct","feedback":[]}';
  let finish: "length" | "stop" = "stop";
  const calls: Call[] = [];
  const engine = {
    async createChatCompletion(call: Call) {
      calls.push(call);
      call.onData({
        id: "test", created: 0, object: "chat.completion.chunk", model: "test",
        choices: [{ index: 0, delta: { content: text }, logprobs: null, finish_reason: finish }],
        timings: { cache_n: 101, prompt_n: 17, prompt_ms: 0, predicted_n: 12, predicted_ms: 0,
          prompt_per_second: 0, prompt_per_token_ms: 0, predicted_per_second: 0, predicted_per_token_ms: 0 },
      });
    },
  } as unknown as Pick<Wllama, "createChatCompletion">;
  return {
    slot: new GradingSlot(engine), calls,
    output(value: string, reason: "length" | "stop" = "stop") { text = value; finish = reason; },
  };
}
const request: LocalRequest = {
  owner: "one", revision: 1, task: "grade", system: "Evaluate the current exercise.",
  input: "card A", schema: { type: "object" },
};
const signal = new AbortController().signal;

test("prewarm is single-use per scope and every attempt supplies only the current exercise", async () => {
  const { slot, calls } = stub();
  assert.equal(loadOptions.n_parallel, 1);
  await slot.complete(request, signal, true);
  assert.equal(await slot.complete(request, signal, true), null);
  await slot.complete(request, signal);
  const result = await slot.complete({ ...request, input: "different card B" }, signal);
  assert.deepEqual(calls.map((call) => call.cache_prompt), [false, true, true]);
  assert.deepEqual(calls.map((call) => call.messages), [
    [{ role: "system", content: request.system }, { role: "user", content: "{}" }],
    [{ role: "system", content: request.system }, { role: "user", content: "card A" }],
    [{ role: "system", content: request.system }, { role: "user", content: "different card B" }],
  ]);
  assert.equal(calls[0].max_tokens, 1);
  assert.deepEqual(calls[2].response_format?.json_schema?.schema, request.schema);
  assert.equal(result?.trace.cachedTokens, 101);
  assert.equal(result?.trace.prefillTokens, 17);
  assert.equal(JSON.stringify(result?.trace).includes("card"), false);
});

test("account, task, revision, effective prompt, and schema invalidate the evaluated prefix", async () => {
  const { slot, calls } = stub();
  let previous = request;
  for (const change of [{}, { owner: "two" }, { task: "generate" as const }, { revision: 2 },
    { system: "Saved teaching text" }, { schema: { type: "array" } }, { task: "grade" as const }]) {
    previous = { ...previous, ...change };
    await slot.complete(previous, signal);
    assert.equal(calls.at(-1)?.cache_prompt, false);
    await slot.complete(previous, signal);
    assert.equal(calls.at(-1)?.cache_prompt, true);
  }
  slot.invalidate();
  await slot.complete(previous, signal);
  assert.equal(calls.at(-1)?.cache_prompt, false);
});

test("malformed, truncated, and aborted local inference can never return a verdict", async () => {
  const { slot, output } = stub();
  output("incomplete");
  await assert.rejects(slot.complete(request, signal), InvalidLocalOutput);
  output('{"verdict":"correct","feedback":[]}', "length");
  await assert.rejects(slot.complete(request, signal), InvalidLocalOutput);
  const aborted = AbortSignal.abort();
  await assert.rejects(slot.complete(request, aborted), /interrupt/i);
  output('{"verdict":"correct","feedback":[]}');
  const recovered = await slot.complete(request, signal);
  assert.deepEqual(recovered?.value, { verdict: "correct", feedback: [] });
});

test("the model manifest pins the content and runtime, and a server status read never starts inference", async () => {
  assert.match(modelURL, /\/resolve\/[a-f0-9]{40}\/.+\.gguf$/);
  assert.match(localModel.sha256, /^[a-f0-9]{64}$/);
  const status = await getLocalStatus("account");
  assert.equal(status.bytes, 2_889_514_080);
  assert.equal(status.supported, false);
  assert.equal(status.cached, false);
  assert.equal(status.consented, false);
});

test("only an AI's sole edit adding final です to exactly reach a reference receives register-only credit", async () => {
  const { applyRegisterRule } = await import("../src/local/register");
  const grade = {
    verdict: "retry", feedback: [{ type: "correction", quote: "傘", occurrence: 1, replacement: "傘です", explanation: "Use a polite ending." }],
  } as const;
  const result = applyRegisterRule({ ...grade, feedback: [...grade.feedback] }, "これは 傘。", ["これは傘です。"]);
  assert.equal(result.verdict, "correct");
  assert.equal(result.feedback[0].type, "tip");
  const badAdjective = {
    verdict: "retry", feedback: [{ type: "correction", quote: "だ", occurrence: 1, replacement: "です", explanation: "Drop the だ." }],
  } as const;
  assert.equal(applyRegisterRule({ ...badAdjective, feedback: [...badAdjective.feedback] }, "面白いだ", ["面白いです。"]).verdict, "retry");
  assert.equal(applyRegisterRule({ ...grade, feedback: [...grade.feedback] }, "これは傘。", ["これは私の傘です。"]).verdict, "retry");
});
