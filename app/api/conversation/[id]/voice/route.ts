import { z } from "zod";
import { speakJapanese, transcribeJapanese, VoiceRateLimitError } from "@/src/providers/voice";
import { readSpokenReply, requireSpokenConversation } from "@/src/server/conversation";
import { errorResponse, readBody, readBytes } from "@/src/server/http";
import { checkOrigin, getSession } from "@/src/server/session";
import { insist } from "@/src/shared/errors";
import { conversationAudioLimit } from "@/src/shared/types";

export const runtime = "nodejs";
const recordingFormats = new Map([
  ["audio/webm", "audio/webm"], ["audio/ogg", "audio/ogg"], ["audio/mp4", "audio/m4a"],
  ["audio/wav", "audio/wav"],
]);

export async function POST(request: Request, { params }: RouteContext<"/api/conversation/[id]/voice">) {
  try {
    checkOrigin(request);
    const session = await getSession();
    insist(session, "Sign in to continue.", 401);
    const { id } = await params;
    const userId = session.user.id;
    const speechProvider = requireSpokenConversation(userId, id);
    const headers = { "Cache-Control": "no-store" };
    const mime = request.headers.get("content-type")?.split(";")[0];
    if (mime === "application/json") {
      const { turnId } = z.object({ turnId: z.uuid() }).parse(await readBody(request));
      const reply = readSpokenReply(id, turnId);
      const audio = speakJapanese(userId, speechProvider, reply, request.signal);
      const first = await audio.next();
      insist(!first.done, "The selected provider returned no reply audio. Try again.", 502);
      const body = new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(first.value); },
        async pull(controller) {
          const next = await audio.next();
          if (next.done) controller.close();
          else controller.enqueue(next.value);
        },
        async cancel() { await audio.return(undefined); },
      });
      return new Response(body, { headers: { ...headers, "Content-Type": "application/octet-stream" } });
    }
    const format = mime && recordingFormats.get(mime);
    insist(format, "This recording format is unsupported. Try a different browser.", 415);
    const recording = await readBytes(request, conversationAudioLimit, "The recording is too large. Try a shorter message.");
    insist(recording.length, "Record a message first.", 422);
    const text = await transcribeJapanese(userId, recording, format, request.signal);
    return Response.json({ text }, { headers });
  } catch (error) {
    const response = errorResponse(error);
    if (error instanceof VoiceRateLimitError && error.retryAfter) {
      response.headers.set("Retry-After", error.retryAfter);
    }
    return response;
  }
}
