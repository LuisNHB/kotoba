import { createAnthropic } from "@ai-sdk/anthropic";
import { createDeepSeek } from "@ai-sdk/deepseek";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import { createXai } from "@ai-sdk/xai";
import { generateText, jsonSchema, Output, type SystemModelMessage } from "ai";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { z } from "zod";
import { toProviderSchema } from "@/src/content/schemas";
import { digest } from "./crypto";
import {
  type ExternalRequest,
  type ModelChoice,
  ProviderError,
  type ProviderKind,
  safeProviderError,
} from "./types";

const openAI = "https://api.openai.com/v1";
const claude = "https://api.anthropic.com/v1";
const gemini = "https://generativelanguage.googleapis.com/v1beta";
const deepseek = "https://api.deepseek.com";
const grok = "https://api.x.ai/v1";
const openRouter = "https://openrouter.ai/api/v1";
const catalogURLs: Record<ProviderKind, string> = {
  openai: openAI + "/models",
  chatgpt: openAI + "/models",
  anthropic: claude + "/models?limit=1000",
  google: gemini + "/models?pageSize=100",
  deepseek: deepseek + "/models",
  xai: grok + "/language-models",
  openrouter: openRouter + "/models/user",
};
const id = z.string().min(1).max(256);
const label = z.string().max(200).optional();
const modelList = z.object({
  data: z.array(z.object({
    id,
    display_name: label,
    capabilities: z.object({
      structured_outputs: z.object({ supported: z.boolean() }).optional(),
    }).nullish(),
  })),
  has_more: z.boolean().optional(),
  last_id: id.nullish(),
});
const planList = z.object({
  models: z.array(z.object({ slug: id, display_name: label, visibility: z.string() })),
});
const geminiList = z.object({
  models: z.array(z.object({
    name: id,
    displayName: label,
    supportedGenerationMethods: z.array(z.string()).default([]),
  })),
  nextPageToken: z.string().optional(),
});
const grokList = z.object({ models: z.array(z.object({ id })) });
const routedModelList = z.object({
  data: z.array(z.object({
    id,
    name: label,
    architecture: z.object({ input_modalities: z.array(z.string()), output_modalities: z.array(z.string()) }),
    supported_parameters: z.array(z.string()).default([]),
  })),
});

function openAITextModel(id: string) {
  return /^(gpt-|chatgpt-|o[1-9](?:-|$)|ft:)/.test(id) &&
    !/(realtime|transcrib|tts|audio|image|search-preview|computer-use|deep-research|decisions|embedding|moderation|turbo-instruct)/i
      .test(id);
}

export function selectModel(choices: ModelChoice[], selected?: string) {
  if (!choices.length) {
    throw new ProviderError("This credential has no available text models.", "unavailable");
  }
  if (!selected) {
    return choices.find((m) => /^(gpt-[\d.]+-(luna|mini)|claude-haiku-[\d-]+|gemini-[\d.]+-flash|deepseek-(flash|chat)|grok-.*fast-non-reasoning)$/.test(m.id)) ??
      choices[0];
  }
  const match = choices.find((m) => m.id === selected);
  if (!match) {
    throw new ProviderError("That model is unavailable for this connection. Refresh the model list.");
  }
  return match;
}

export async function enumerateModels(
  kind: ProviderKind,
  credential: string,
  signal: AbortSignal,
): Promise<ModelChoice[]> {
  let url = catalogURLs[kind];
  const headers: Record<string, string> = kind === "anthropic"
    ? { "x-api-key": credential, "anthropic-version": "2023-06-01" }
    : kind === "google"
    ? { "x-goog-api-key": credential }
    : { Authorization: "Bearer " + credential };
  const choices: ModelChoice[] = [];
  try {
    for (let page = 0; page < 10; page++) {
      const res = await fetch(url, { headers, signal, cache: "no-store", redirect: "error" });
      if (!res.ok) throw { statusCode: res.status };
      const value: unknown = await res.json();
      if (kind === "chatgpt") {
        return planList.parse(value).models.filter((m) => m.visibility === "list")
          .map((m) => ({ id: m.slug, label: m.display_name || m.slug, format: "native" }));
      }
      if (kind === "google") {
        const list = geminiList.parse(value);
        for (const model of list.models) {
          const id = model.name.replace(/^models\//, "");
          if (!model.supportedGenerationMethods.includes("generateContent") ||
              /(?:^|[-_])(?:image|tts|audio|live|robotics|computer-use)(?:[-_]|$)/i.test(id)) continue;
          choices.push({ id, label: model.displayName || id, format: "native" });
        }
        if (!list.nextPageToken) break;
        url = catalogURLs.google + "&pageToken=" + encodeURIComponent(list.nextPageToken);
        continue;
      }
      if (kind === "xai") {
        return grokList.parse(value).models.map(({ id }) => ({ id, label: id, format: "native" }));
      }
      if (kind === "openrouter") {
        return routedModelList.parse(value).data
          .filter((m) => m.architecture.input_modalities.includes("text") && m.architecture.output_modalities.includes("text"))
          .map((m) => ({
            id: m.id,
            label: m.name || m.id,
            format: m.supported_parameters.includes("structured_outputs") ? "native" as const : "text" as const,
          }))
          .sort((a, b) => Number(b.format === "native") - Number(a.format === "native"));
      }
      const list = modelList.parse(value);
      for (const model of list.data) {
        if (kind === "openai" && !openAITextModel(model.id)) continue;
        const format = kind === "anthropic" && model.capabilities?.structured_outputs?.supported === false
          ? "tool"
          : /^(gpt-3\.5|gpt-4(?:-|$))/.test(model.id)
          ? "text"
          : "native";
        choices.push({ id: model.id, label: model.display_name || model.id, format });
      }
      if (!list.has_more || kind !== "anthropic" || !list.last_id) break;
      url = claude + "/models?limit=1000&after_id=" + encodeURIComponent(list.last_id);
    }
    return choices;
  } catch (error) {
    throw safeProviderError(error);
  }
}

function modernCache(model: string) {
  const version = /^gpt-(\d+)(?:\.(\d+))?(?:-|$)/.exec(model);
  return !!version && (+version[1] >= 6 || (+version[1] === 5 && +(version[2] || 0) >= 6));
}

class UnsupportedFormat extends Error {}
type Task = Pick<ExternalRequest<unknown>, "task" | "schema" | "system" | "input">;
type Attempt = {
  kind: ProviderKind;
  credential: string;
  owner: string;
  model: ModelChoice;
  request: Task;
  signal: AbortSignal;
};

function formatRejected(status: unknown, message: unknown) {
  return status === 400 && typeof message === "string" &&
    /text\.format|response.?format|json.?schema|structured.?output|output.?format|format.type/i.test(message);
}

function streamError(response: { error?: { code?: string } } | undefined) {
  const code = response?.error?.code;
  if (code === "subscription_sharing_usage_limit_exceeded") {
    return new ProviderError(
      "The ChatGPT plan or this app reached a usage limit. Review usage in ChatGPT Settings.",
      "quota",
    );
  }
  if (code === "subscription_sharing_invalid_user") {
    return new ProviderError("Reconnect your ChatGPT plan in Settings.", "auth");
  }
  return new ProviderError(
    "The ChatGPT plan could not complete this request. Check plan access and try again.",
    "unavailable",
  );
}

// The plan route requires streaming through response.completed and rejects several
// normal API settings, including max_output_tokens. Bound the stream on our side.
async function planOutput(a: Attempt, prefix: string, schema: Record<string, unknown>, cacheKey: string) {
  const explicit = modernCache(a.model.id);
  const developer = {
    role: "developer",
    content: explicit
      ? [{ type: "input_text", text: prefix, prompt_cache_breakpoint: { mode: "explicit" } }]
      : prefix,
  };
  const response = await fetch(openAI + "/responses", {
    method: "POST",
    headers: { Authorization: "Bearer " + a.credential, "Content-Type": "application/json" },
    cache: "no-store",
    redirect: "error",
    signal: a.signal,
    body: JSON.stringify({
      model: a.model.id,
      store: false,
      stream: true,
      input: [developer, { role: "user", content: a.request.input }],
      prompt_cache_key: cacheKey,
      ...(explicit && { prompt_cache_options: { mode: "explicit" } }),
      ...(a.model.format !== "text" &&
        {
          text: { format: { type: "json_schema", name: "kotoba_" + a.request.task, strict: true, schema } },
        }),
    }),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    if (formatRejected(response.status, error?.error?.param ?? error?.error?.message)) {
      throw new UnsupportedFormat();
    }
    if (error?.error?.code === "subscription_sharing_usage_limit_exceeded") throw streamError(error);
    throw { statusCode: response.status };
  }
  if (!response.body) throw streamError(undefined);
  const events = response.body.pipeThrough(new TextDecoderStream())
    .pipeThrough(new EventSourceParserStream({ maxBufferSize: 384_000 })).getReader();
  let text = "";
  const limit = a.request.task === "generate" ? 64_000 : 16_000;
  try {
    for (;;) {
      const { done, value } = await events.read();
      if (done) break;
      if (value.data === "[DONE]") break;
      const event = JSON.parse(value.data);
      if (event.type === "response.output_text.delta" && typeof event.delta === "string") text += event.delta;
      if (text.length > limit) {
        throw new ProviderError("The model response exceeded the output budget.", "format");
      }
      if (
        event.type === "response.failed" || event.type === "error" || event.type === "response.incomplete"
      ) throw streamError(event.response);
      if (event.type === "response.completed") {
        if (event.response?.status && event.response.status !== "completed") {
          throw streamError(event.response);
        }
        return JSON.parse(text);
      }
    }
    throw new ProviderError("The ChatGPT stream was interrupted before completion.", "unavailable");
  } finally {
    await events.cancel().catch(() => {});
  }
}

async function infer(a: Attempt): Promise<unknown> {
  const schema = toProviderSchema(a.request.schema as Record<string, unknown>);
  const prefix = a.model.format === "text"
    ? a.request.system + "\nReturn only a JSON object with this schema.\n" + JSON.stringify(schema)
    : a.request.system;
  const cacheKey = digest(JSON.stringify([a.owner, a.kind, a.model.id, a.request.task, prefix, schema]));
  if (a.kind === "chatgpt") return planOutput(a, prefix, schema, cacheKey);
  const anthropic = a.kind === "anthropic";
  const explicit = a.kind === "openai" && modernCache(a.model.id);
  const instruction: SystemModelMessage = {
    role: "system",
    content: prefix,
    ...(anthropic && { providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } }),
    ...(explicit && { providerOptions: { openai: { promptCacheBreakpoint: { mode: "explicit" } } } }),
  };
  const credentials = { apiKey: a.credential };
  const legacyChat = /^(gpt-3\.5-|gpt-4(?:-|$))/.test(a.model.id);
  const openAIClient = a.kind === "openai" ? createOpenAI(credentials) : undefined;
  const model = openAIClient
    ? (legacyChat ? openAIClient.chat(a.model.id) : openAIClient.responses(a.model.id))
    : a.kind === "google" ? createGoogle(credentials)(a.model.id)
    : a.kind === "deepseek" ? createDeepSeek(credentials).chat(a.model.id)
    : a.kind === "xai" ? createXai(credentials).responses(a.model.id)
    : a.kind === "openrouter" ? createOpenAI({ ...credentials, baseURL: openRouter }).chat(a.model.id)
    : createAnthropic(credentials)(a.model.id);
  const providerOptions: NonNullable<Parameters<typeof generateText>[0]["providerOptions"]> = {};
  if (anthropic) {
    providerOptions.anthropic = { structuredOutputMode: a.model.format === "tool" ? "jsonTool" : "auto" };
  } else if (a.kind === "openai") {
    providerOptions.openai = {
      store: false,
      ...(!legacyChat && { promptCacheKey: cacheKey }),
      ...(explicit && { promptCacheOptions: { mode: "explicit" } }),
    };
  } else if (a.kind === "xai") {
    providerOptions.xai = { store: false };
  } else if (a.kind === "deepseek" && /^deepseek-(v4-|flash)/.test(a.model.id)) {
    providerOptions.deepseek = { thinking: { type: "disabled" } };
  }
  const options = {
    model,
    instructions: instruction,
    prompt: a.request.input,
    abortSignal: a.signal,
    maxRetries: 0,
    maxOutputTokens: a.request.task === "generate" ? 6500 : 2000,
    ...(/^(gpt-4o|gpt-4\.1|gpt-3\.5|claude-3-|claude-haiku-4-5)/.test(a.model.id) && { temperature: 0 }),
    providerOptions,
    onWarning: () => {},
  } as const;
  try {
    if (a.model.format === "text") return JSON.parse((await generateText(options)).text);
    const result = await generateText({
      ...options,
      output: Output.object({ name: "kotoba_" + a.request.task, schema: jsonSchema(schema) }),
    });
    return result.output;
  } catch (error) {
    const api = error as { statusCode?: number; message?: string; data?: { error?: { param?: string } } };
    if (
      formatRejected(api?.statusCode, api?.data?.error?.param) ||
      formatRejected(api?.statusCode, api?.message)
    ) throw new UnsupportedFormat();
    throw error;
  }
}

export async function validatedInference<T>(
  attempt: Attempt,
  validate: (value: unknown) => T,
  transport = infer,
) {
  let format = attempt.model.format;
  for (let n = 0; n < 2; n++) {
    try {
      const request = n === 0 ? attempt.request : {
        ...attempt.request,
        input: attempt.request.input +
          "\nReturn the complete required JSON object. Recheck every field against the supplied exercise and contract.",
      };
      const raw = await transport({ ...attempt, model: { ...attempt.model, format }, request });
      try {
        return { value: validate(raw), format };
      } catch {
        throw new ProviderError("The response failed the application's content or anchor checks.", "format");
      }
    } catch (error) {
      if (error instanceof UnsupportedFormat && n === 0) {
        format = attempt.kind === "anthropic" && format === "native" ? "tool" : "text";
        continue;
      }
      const safe = safeProviderError(error);
      if (safe.reason !== "format" || n === 1 || attempt.signal.aborted) throw safe;
    }
  }
  throw new ProviderError("The model returned an unusable response.", "format");
}

export async function verifyInference(
  owner: string,
  kind: ProviderKind,
  credential: string,
  model: ModelChoice,
  signal: AbortSignal,
) {
  const schema = {
    type: "object",
    properties: { ready: { type: "boolean" } },
    additionalProperties: false,
    required: ["ready"],
  };
  const { format } = await validatedInference({
    owner,
    kind,
    credential,
    model,
    signal,
    request: {
      task: "grade",
      system: "Verify this connection. Return the requested JSON object.",
      input: 'Return {"ready":true}.',
      schema,
    },
  }, (value) => z.strictObject({ ready: z.literal(true) }).parse(value));
  return { ...model, format };
}
