"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { deckDifficulties } from "@/src/content/schemas";
import { act, errorText } from "@/src/shared/client";
import { conversationTopicLimit } from "@/src/shared/types";
import { ConnectAI } from "./conversation-connection";
import { Button } from "./ui/button";
import { InlineError } from "./ui/feedback";

export function ConversationSetup({ connected }: { connected: boolean }) {
  const router = useRouter();
  const requestId = useRef("");
  const sending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [opening, startTransition] = useTransition();
  const [error, setError] = useState("");
  const busy = saving || opening;

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || opening || !connected) return;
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
        id: requestId.current, topic, difficulty: form.get("difficulty"), starter: form.get("starter"),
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
      {!connected && <ConnectAI />}
      <InlineError>{error}</InlineError>
      <div className="actions">
        <Button type="submit" disabled={busy || !connected}>
          {busy ? "Opening…" : "Start conversation"} <ArrowRight aria-hidden="true" />
        </Button>
      </div>
    </form>
  );
}
