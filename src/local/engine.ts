import type { Wllama } from "@wllama/wllama";
import { localModel } from "./model";

export class InvalidLocalOutput extends Error { override name = "InvalidLocalOutput"; }

export type LocalTask = "grade" | "generate" | "review";
export type LocalRequest = {
  owner: string;
  revision: string | number;
  task: LocalTask;
  system: string;
  input: string;
  schema: object;
  maxTokens?: number;
  signal?: AbortSignal;
};
export type PrefixTrace = {
  task: LocalTask;
  phase: "prepare" | "request";
  cachedTokens: number | null;
  prefillTokens: number | null;
  firstTokenMs: number | null;
  totalMs: number;
};

// Sampling, the tokenizer, and the chat template are fixed by this runtime configuration and GGUF.
export const loadOptions = {
  n_ctx: 8192, n_batch: 256, n_ubatch: 128, n_parallel: 1, n_threads: 1,
  n_gpu_layers: 99, ctx_shift: false, reasoning: false, warmup: false, seed: 7,
} as const;

function scopeOf(request: LocalRequest) {
  return JSON.stringify([request.owner, request.task, request.revision, localModel.revision,
    localModel.sha256, localModel.runtime, loadOptions, request.system, request.schema]);
}

/**
 * One llama.cpp slot reuses the longest matching token prefix, and rewinds before the first
 * differing token. Each call still supplies a complete, independent, schema-constrained request.
 */
export class GradingSlot {
  private scope: string | null = null;
  constructor(private engine: Pick<Wllama, "createChatCompletion">) {}

  invalidate() { this.scope = null; }

  async complete(request: LocalRequest, signal: AbortSignal, prepare = false) {
    const scope = scopeOf(request);
    if (prepare && scope === this.scope) return null;
    const warm = scope === this.scope;
    const started = performance.now();
    let text = "";
    let finished = "";
    const trace: PrefixTrace = {
      task: request.task, phase: prepare ? "prepare" : "request",
      cachedTokens: null, prefillTokens: null, firstTokenMs: null, totalMs: 0,
    };
    try {
      signal.throwIfAborted();
      await this.engine.createChatCompletion({
        messages: [{ role: "system", content: request.system }, { role: "user", content: prepare ? "{}" : request.input }],
        response_format: { type: "json_schema", json_schema: { name: `kotoba_${request.task}`, schema: request.schema, strict: true } },
        cache_prompt: warm, temperature: 0, max_tokens: prepare ? 1 : request.maxTokens ?? (request.task === "generate" ? 3000 : 900),
        abortSignal: signal, stream: true, return_progress: true, timings_per_token: true,
        onData: (chunk) => {
          const choice = chunk.choices?.[0];
          const delta = choice?.delta?.content;
          if (typeof delta === "string" && delta.length) {
            trace.firstTokenMs ??= performance.now() - started;
            text += delta;
          }
          if (choice?.finish_reason) finished = choice.finish_reason;
          if (chunk.timings) {
            trace.cachedTokens = chunk.timings.cache_n;
            trace.prefillTokens = chunk.timings.prompt_n;
          } else if (chunk.prompt_progress) {
            trace.cachedTokens = chunk.prompt_progress.cache;
            trace.prefillTokens = chunk.prompt_progress.processed;
          }
        },
      });
      signal.throwIfAborted();
      trace.totalMs = performance.now() - started;
      this.scope = scope;
      if (prepare) return { value: null, trace };
      if (finished === "length") throw new InvalidLocalOutput("The model reached its output limit.");
      return { value: JSON.parse(text) as unknown, trace };
    } catch (error) {
      this.invalidate();
      if (signal.aborted) throw new Error("Local grading was interrupted. The answer can be submitted again.");
      if (error instanceof SyntaxError) throw new InvalidLocalOutput("The local model returned incomplete JSON. Try again or choose another AI mode.");
      throw error;
    }
  }
}
