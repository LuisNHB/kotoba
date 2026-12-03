"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useTransition, type FormEvent, type KeyboardEvent } from "react";
import { ChevronLeft, MessageCircle, RotateCcw, Send, XCircle } from "lucide-react";
import { act, errorText, RequestError } from "@/src/shared/client";
import { conversationMessageLimit, type ConversationResponse, type ConversationTurn, type ConversationView } from "@/src/shared/types";
import { ConnectAI } from "./conversation-connection";
import { Button } from "./ui/button";
import { InlineError, notify } from "./ui/feedback";
import { FeedbackList, MarkedAnswer } from "./ui/language-feedback";

const japanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

function ChatMessage({ message, speaker, reveal = false }: { message: string; speaker: "You" | "AI"; reveal?: boolean }) {
  return (
    <div className="chat-message" data-speaker={speaker} data-reveal={reveal || undefined}>
      <span className="chat-speaker">{speaker}</span>
      <p lang={speaker === "AI" || japanese.test(message) ? "ja" : "en"}>{message}</p>
    </div>
  );
}

export function Conversation({ initial, connected }: { initial: ConversationView; connected: boolean }) {
  const router = useRouter();
  const [submitted, setSubmitted] = useState<ConversationTurn[]>([]);
  const [pending, setPending] = useState<{ message: string | null } | null>(null);
  const [latestResult, setLatestResult] = useState<string>();
  const [draft, setDraft] = useState("");
  const [retrying, setRetrying] = useState<string>();
  const [problem, setProblem] = useState<{ message: string; stale: boolean }>();
  const [refreshing, startRefresh] = useTransition();
  const active = useRef<AbortController | null>(null);
  const requestId = useRef("");
  const transcript = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const followLatest = useRef(true);
  const composing = useRef(false);
  const compositionEnded = useRef(-Infinity);

  const { id, starter, topic, difficulty } = initial;
  const turns = [...initial.turns, ...submitted.filter((turn) => turn.position > initial.revision)];
  const last = turns.at(-1);
  const correction = last?.reply === null ? last : undefined;
  const editingCorrection = Boolean(correction && retrying === correction.id);
  const needsOpening = starter === "ai" && !last;
  const showComposer = connected && !needsOpening && (!correction || editingCorrection);
  const busy = Boolean(pending) || refreshing;

  const send = useCallback(async (message: string | null, turnId: string, revision: number) => {
    if (active.current || !connected) return;
    const request = new AbortController();
    active.current = request;
    followLatest.current = true;
    setPending({ message });
    setProblem(undefined);
    try {
      const { turn, switchedTo } = await act<ConversationResponse>("conversation.turn", {
        conversationId: id, id: turnId, revision, message,
      }, request.signal);
      request.signal.throwIfAborted();
      setSubmitted((old) => [...old.filter((entry) => entry.position < turn.position && entry.reply !== null), turn]);
      setLatestResult(turn.id);
      setDraft("");
      requestId.current = "";
      if (switchedTo) notify(`Used ${switchedTo} as the fallback connection.`, `fallback-${turnId}`);
    } catch (error) {
      if (!request.signal.aborted) {
        setProblem({ message: errorText(error), stale: error instanceof RequestError && error.status === 409 });
      }
    } finally {
      active.current = null;
      if (!request.signal.aborted) setPending(null);
    }
  }, [connected, id]);

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!needsOpening || !connected) return;
    const timer = window.setTimeout(() => { void send(null, id, 0); });
    return () => window.clearTimeout(timer);
  }, [connected, id, needsOpening, send]);
  useLayoutEffect(() => {
    const panel = transcript.current;
    if (panel && followLatest.current) panel.scrollTop = panel.scrollHeight;
  }, [editingCorrection, last, pending]);
  useLayoutEffect(() => {
    if (busy) return;
    if (correction && !editingCorrection && correction.id === latestResult) {
      retryButton.current?.focus({ preventScroll: true });
    } else if (showComposer && (editingCorrection || window.matchMedia("(pointer: fine)").matches)) {
      field.current?.focus({ preventScroll: true });
    }
  }, [busy, correction, editingCorrection, latestResult, showComposer]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || problem?.stale || composing.current || !draft.trim()) return;
    requestId.current ||= crypto.randomUUID();
    void send(draft.trim(), requestId.current, last?.position ?? initial.revision);
  }

  function enter(event: KeyboardEvent<HTMLTextAreaElement>) {
    const native = event.nativeEvent;
    if (event.key !== "Enter" || event.shiftKey || composing.current || native.isComposing || native.keyCode === 229) return;
    event.preventDefault();
    if (!event.repeat && performance.now() - compositionEnded.current >= 35) event.currentTarget.form?.requestSubmit();
  }

  function reload() {
    setProblem(undefined);
    startRefresh(() => router.refresh());
  }

  return (
    <div className="practice-wrap chat-workspace">
      <div className="practice-top chat-bar">
        <Link href="/conversation" className="iconbtn practice-step" aria-label="All conversations" title="All conversations" prefetch={false}>
          <ChevronLeft aria-hidden="true" />
        </Link>
        <h1 className="practice-deck chat-topic" title={topic}>
          <MessageCircle size={16} aria-hidden="true" /> <span>{topic}</span>
        </h1>
        <span className="level practice-position"><span className="sr-only">Difficulty </span>{difficulty}</span>
      </div>
      <div
        className="chat-transcript"
        ref={transcript}
        role="region"
        aria-label="Conversation transcript"
        tabIndex={0}
        onScroll={(event) => {
          const panel = event.currentTarget;
          followLatest.current = panel.scrollHeight - panel.clientHeight - panel.scrollTop < 80;
        }}
      >
        <div className="chat-thread" role="log" aria-label="Messages">
          {turns.map((turn) => turn.reply !== null && (
            <div className="chat-turn" key={turn.id}>
              {turn.message !== null && <ChatMessage message={turn.message} speaker="You" />}
              <ChatMessage message={turn.reply} speaker="AI" reveal={latestResult === turn.id} />
            </div>
          ))}
          {correction && (
            <section className="chat-correction" aria-label="Message correction">
              <div className="chat-message" data-speaker="You">
                <span className="chat-speaker">You</span>
                <MarkedAnswer answer={correction.message ?? ""} feedback={correction.feedback} className="chat-marked-answer" />
              </div>
              <div className="chat-correction-body">
                <div className="verdict" data-verdict="retry" role="status"><XCircle aria-hidden="true" /><strong>Try again</strong></div>
                <FeedbackList feedback={correction.feedback} />
                {!editingCorrection && (
                  <Button ref={retryButton} type="button" disabled={busy || !connected} onClick={() => {
                    requestId.current = "";
                    setDraft(correction.message ?? "");
                    setRetrying(correction.id);
                    followLatest.current = true;
                  }}>
                    <RotateCcw aria-hidden="true" /> Retry
                  </Button>
                )}
              </div>
            </section>
          )}
          {pending ? (
            <div className="chat-turn">
              {pending.message !== null && <ChatMessage message={pending.message} speaker="You" />}
              <div className="chat-typing" role="status">
                AI is typing <span className="chat-dots" aria-hidden="true"><i /><i /><i /></span>
              </div>
            </div>
          ) : !last && !needsOpening && connected ? <p className="chat-empty">Send the first message to get started.</p> : null}
        </div>
      </div>
      <div className="chat-footer">
        {!connected && <ConnectAI />}
        <InlineError>{problem?.message}</InlineError>
        {problem?.stale ? (
          <Button type="button" variant="outline" disabled={busy} onClick={reload}>Reload chat</Button>
        ) : needsOpening && problem && (
          <Button type="button" variant="outline" disabled={busy || !connected} onClick={() => send(null, id, 0)}>Retry opening</Button>
        )}
        {showComposer && (
          <form className="chat-composer" onSubmit={submit}>
            <label htmlFor="chat-message" className="sr-only">Your message</label>
            <textarea
              ref={field}
              id="chat-message"
              rows={1}
              maxLength={conversationMessageLimit}
              placeholder="Type your message"
              value={draft}
              readOnly={busy}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              onChange={(event) => { setDraft(event.target.value); requestId.current = ""; }}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={() => { composing.current = false; compositionEnded.current = performance.now(); }}
              onKeyDown={enter}
            />
            <Button type="submit" disabled={busy || problem?.stale || !draft.trim()}>
              <Send aria-hidden="true" /> {editingCorrection ? "Resend" : "Send"}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
