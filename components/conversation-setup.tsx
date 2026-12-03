"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { deckDifficulties } from "@/src/content/schemas";
import { act, errorText } from "@/src/shared/client";
import { conversationTopicLimit, type ConversationMode, type SpeechProvider } from "@/src/shared/types";
import { ConnectAI, ConnectVoice } from "./conversation-connection";
import { Button } from "./ui/button";
import { InlineError } from "./ui/feedback";

export function ConversationSetup({ mode, connected, voiceConnections }: {
  mode: ConversationMode;
  connected: boolean;
  voiceConnections: Record<SpeechProvider, boolean>;
}) {
  const router = useRouter();
  const requestId = useRef("");
  const sending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [opening, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [speechProvider, setSpeechProvider] = useState<SpeechProvider>(
    voiceConnections.openai && !voiceConnections.google ? "openai" : "google",
  );
  const busy = saving || opening;
  const needsVoice = mode === "speak" && !voiceConnections[speechProvider];

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || opening || !connected || needsVoice) return;
    const form = new FormData(event.currentTarget);
    const topic = String(form.get("topic") ?? "").trim();
    if (!topic) {
      setError("Enter a conversation topic.");
      return;
    }
    sending.current = true;
    setSaving(true);
    setError("");
    requestId.current ||= crypto.randomUUID();
    try {
      const { id } = await act<{ id: string }>("conversation.create", {
        id: requestId.current, mode, topic, difficulty: form.get("difficulty"), starter: form.get("starter"),
        ...(mode === "speak" && { speechProvider }),
      });
      startTransition(() => router.replace(`/conversation/${id}`));
    } catch (error) {
      setError(errorText(error));
    } finally {
      sending.current = false;
      setSaving(false);
    }
  }

  return (
    <form className="panel chat-setup" onSubmit={start} onChange={() => { requestId.current = ""; }}>
      <label>
        Topic
        <input name="topic" maxLength={conversationTopicLimit} placeholder="e.g. Ordering at a café" required disabled={busy} />
      </label>
      <div className="chat-setup-options">
        <fieldset disabled={busy}>
          <legend>Who starts?</legend>
          <div className="chat-starters">
            <label><input type="radio" name="starter" value="ai" defaultChecked /> AI starts</label>
            <label><input type="radio" name="starter" value="you" /> I start</label>
          </div>
        </fieldset>
        <label>
          Difficulty
          <select name="difficulty" defaultValue="N5" disabled={busy}>
            {deckDifficulties.map((level) => <option key={level}>{level}</option>)}
          </select>
        </label>
      </div>
      {mode === "speak" && (
        <label>
          Voice provider
          <select name="speechProvider" value={speechProvider} disabled={busy}
            aria-describedby="voice-provider-help"
            onChange={(event) => setSpeechProvider(event.target.value === "openai" ? "openai" : "google")}>
            <option value="google">Gemini</option>
            <option value="openai">OpenAI</option>
          </select>
          <span id="voice-provider-help" className="help">Recording uses Gemini. This controls AI-generated reply audio.</span>
        </label>
      )}
      {!connected && <ConnectAI />}
      {needsVoice && <ConnectVoice provider={speechProvider} />}
      {mode === "speak" && speechProvider === "openai" && !voiceConnections.google && <ConnectVoice recording />}
      <InlineError>{error}</InlineError>
      <div className="actions">
        <Button type="submit" disabled={busy || !connected || needsVoice}>
          {busy ? "Opening…" : "Start conversation"} <ArrowRight aria-hidden="true" />
        </Button>
      </div>
    </form>
  );
}
