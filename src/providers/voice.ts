import { on } from "node:events";
import { EventSourceParserStream } from "eventsource-parser/stream";
import { z } from "zod";
import { conversationAudioRate, conversationMessageLimit, type SpeechProvider } from "../shared/types";
import { AppError } from "../shared/errors";
import { digest } from "./crypto";
import { connectionRows, readKey } from "./store";

const endpoint = "https://generativelanguage.googleapis.com/v1beta/interactions";
const speechModel = "gemini-3.8-flash-lite-tts";
const realtimeEndpoint = "wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini";
const textOutput = z.object({
  status: z.literal("completed"),
  steps: z.array(z.object({
    type: z.string(),
    content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
  })).optional(),
});
const audioDelta = z.object({
  event_type: z.literal("step.delta"),
  delta: z.object({ type: z.literal("audio"), data: z.string().min(1) }),
});

function voiceConnection(userId: string, provider: SpeechProvider) {
  return connectionRows(userId).find((row) => row.kind === provider && row.enabled && row.status === "ready");
}

export function hasVoiceConnection(userId: string, provider: SpeechProvider = "google") {
  return Boolean(voiceConnection(userId, provider));
}

export class VoiceRateLimitError extends AppError {
  constructor(message: string, readonly retryAfter: string | null) {
    super(message, 429);
  }
}

async function interact(userId: string, model: string, body: object, signal: AbortSignal) {
  const connection = voiceConnection(userId, "google");
  if (!connection) throw new AppError("Enable a Gemini API connection in Settings to use Speak.", 409);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": readKey(connection) },
    body: JSON.stringify({ ...body, model, store: false }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
  }).catch(() => { throw new AppError("Gemini voice is unavailable. Try again.", 503); });
  if (response.ok) return response;
  await response.body?.cancel();
  if (response.status === 401 || response.status === 403) {
    throw new AppError("The Gemini connection could not access the voice model. Check the API key in Settings.", 503);
  }
  if (response.status === 429) {
    const message = model === speechModel
      ? "Gemini reply audio reached its usage limit. You can still record and send messages."
      : "Gemini transcription reached its usage limit. You can still type and send messages.";
    throw new VoiceRateLimitError(message, response.headers.get("retry-after"));
  }
  throw new AppError("Gemini voice could not complete the request. Try again.", 502);
}

export async function transcribeJapanese(userId: string, recording: Buffer, mime: string, signal: AbortSignal) {
  const response = await interact(userId, "gemini-3.5-transcribe", {
    input: [{ type: "audio", mime_type: mime, data: recording.toString("base64") }],
    generation_config: { transcription_config: { language_codes: ["ja-JP"], mode: { type: "verbatim" } } },
  }, signal);
  const result = textOutput.safeParse(await response.json().catch(() => null));
  if (!result.success) throw new AppError("Gemini returned an incomplete transcript. Try again.", 502);
  const text = result.data.steps?.filter((step) => step.type === "model_output")
    .flatMap((step) => step.content ?? [])
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "").join("").trim();
  if (!text) throw new AppError("No speech was detected. Try recording again.", 422);
  if (text.length > conversationMessageLimit) throw new AppError("The transcript is too long. Record a shorter message.", 422);
  return text;
}

async function* speakWithGemini(userId: string, reply: string, signal: AbortSignal) {
  const response = await interact(userId, speechModel, {
    input: [{
      type: "user_input",
      content: [{
        type: "text", text: reply,
        annotations: [{ type: "speech_metadata", style: "Natural conversational Japanese at a clear, relaxed pace." }],
      }],
    }],
    response_format: { type: "audio", mime_type: "audio/l16", sample_rate: conversationAudioRate },
    generation_config: { speech_config: [{ voice: "Kore" }] },
    stream: true,
  }, signal);
  if (!response.body) throw new AppError("Gemini returned no reply audio. Try again.", 502);
  const reader = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream()).getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done || value.data === "[DONE]") return;
      const event: { event_type?: string; interaction?: { status?: string } } = JSON.parse(value.data);
      if (event.event_type === "error" || event.interaction?.status === "failed") {
        throw new AppError("Gemini could not generate the reply audio. Try again.", 502);
      }
      const parsed = audioDelta.safeParse(event);
      if (parsed.success) {
        const audio = Buffer.from(parsed.data.delta.data, "base64");
        if (audio.length) yield audio;
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function* speakWithOpenAI(userId: string, reply: string, signal: AbortSignal) {
  const connection = voiceConnection(userId, "openai");
  if (!connection) throw new AppError("Enable an OpenAI API connection in Settings for reply audio.", 409);
  signal.throwIfAborted();
  // Node's WebSocket supports authorization headers through its constructor options.
  const RealtimeSocket = WebSocket as typeof import("undici-types").WebSocket;
  const socket = new RealtimeSocket(realtimeEndpoint, {
    headers: {
      Authorization: "Bearer " + readKey(connection),
      "OpenAI-Safety-Identifier": digest(userId),
    },
  });
  const disconnected = new AbortController();
  const onClose = () => disconnected.abort();
  socket.addEventListener("close", onClose, { once: true });
  const deadline = AbortSignal.any([signal, disconnected.signal, AbortSignal.timeout(45_000)]);
  const unavailable = "OpenAI reply audio is unavailable. Check your API key and Realtime model access in Settings.";
  try {
    for await (const [message] of on(socket, "message", { signal: deadline })) {
      const event: {
        type?: string;
        delta?: string;
        error?: { code?: string };
        response?: { status?: string; status_details?: { error?: { code?: string } } };
      } = JSON.parse((message as MessageEvent<string>).data);
      if (event.type === "session.created") {
        socket.send(JSON.stringify({
          type: "response.create",
          response: {
            conversation: "none",
            output_modalities: ["audio"],
            instructions: "Read the entire supplied script verbatim in natural conversational Japanese at a clear, relaxed pace. Speak only the script.",
            input: [{ type: "message", role: "user", content: [{ type: "input_text", text: reply }] }],
            audio: { output: { format: { type: "audio/pcm", rate: conversationAudioRate }, voice: "marin" } },
          },
        }));
      } else if (event.type === "response.output_audio.delta" && event.delta) {
        const audio = Buffer.from(event.delta, "base64");
        if (audio.length) yield audio;
      } else if (event.type === "error" || event.type === "response.done") {
        if (event.response?.status === "completed") return;
        const code = event.error?.code ?? event.response?.status_details?.error?.code;
        if (code === "rate_limit_exceeded" || code === "insufficient_quota") {
          throw new VoiceRateLimitError("OpenAI reply audio reached its usage limit. You can still send messages.", null);
        }
        throw new AppError(unavailable, 502);
      }
    }
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof AppError) throw error;
    throw new AppError(unavailable, 502);
  } finally {
    socket.removeEventListener("close", onClose);
    socket.close();
  }
}

export function speakJapanese(userId: string, provider: SpeechProvider, reply: string, signal: AbortSignal) {
  return provider === "openai" ? speakWithOpenAI(userId, reply, signal) : speakWithGemini(userId, reply, signal);
}
