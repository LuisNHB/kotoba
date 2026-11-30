"use client";
import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  CornerDownLeft,
  LoaderCircle,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { act, errorText, RequestError } from "@/src/shared/client";
import type { PracticeView, Result } from "@/src/shared/types";
import { annotateAnswer } from "@/src/content/matching";
import { Button } from "./ui/button";
import { InlineError, notify } from "./ui/feedback";

const gradingFeedbackDuration = 500;

export function Practice({ id }: { id: string }) {
  const [view, setView] = useState<PracticeView | null>(null),
    [answer, setAnswer] = useState(""),
    [result, setResult] = useState<Result | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [stale, setStale] = useState(false);
  const [pendingResult, setPendingResult] = useState<Result | null>(null);
  const [focusRevision, setFocusRevision] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null),
    next = useRef<HTMLButtonElement>(null),
    locked = useRef(false),
    held = useRef(false),
    composing = useRef(false),
    ended = useRef(-Infinity),
    requestId = useRef(""),
    controller = useRef<AbortController | null>(null);
  const load = useCallback(
    async (review: "resume" | "start" | "original" = "resume", retain?: PracticeView["card"]) => {
      controller.current?.abort();
      const request = new AbortController();
      controller.current = request;
      locked.current = true;
      setBusy(true);
      setPendingResult(null);
      try {
        const state = await act<PracticeView>("practice.open", { id, review }, request.signal);
        setView(state);
        if (
          !retain ||
          !state.card ||
          retain.cursor.cardId !== state.card.cursor.cardId ||
          retain.cursor.revision !== state.card.cursor.revision
        )
          setAnswer("");
        setResult(null);
        setError("");
        setStale(false);
        requestId.current = "";
        setFocusRevision((revision) => revision + 1);
      } catch (e) {
        if (!request.signal.aborted) setError(errorText(e));
      } finally {
        if (!request.signal.aborted) {
          locked.current = false;
          setBusy(false);
        }
      }
    },
    [id],
  );
  useEffect(() => {
    const initial = window.setTimeout(() => {
      void load();
    });
    const release = (e: KeyboardEvent) => {
      if (e.key === "Enter") held.current = false;
    };
    const blur = () => {
      held.current = false;
    };
    window.addEventListener("keyup", release);
    window.addEventListener("blur", blur);
    return () => {
      window.clearTimeout(initial);
      controller.current?.abort();
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", blur);
    };
  }, [load]);
  useEffect(() => {
    if (!pendingResult) return;
    const signal = controller.current?.signal;
    const timer = window.setTimeout(() => {
      if (signal?.aborted) return;
      setPendingResult(null);
      setResult(pendingResult);
      locked.current = false;
      setBusy(false);
    }, gradingFeedbackDuration);
    return () => window.clearTimeout(timer);
  }, [pendingResult]);
  useLayoutEffect(() => {
    if (result) next.current?.focus({ preventScroll: true });
    else if (focusRevision > 0) {
      const input = field.current;
      input?.focus({ preventScroll: window.matchMedia("(pointer: fine)").matches });
    }
  }, [result, focusRevision]);
  async function submit() {
    if (locked.current || !view?.card || !answer.trim() || composing.current) return;
    const { cursor } = view.card;
    locked.current = true;
    setBusy(true);
    setError("");
    requestId.current ||= crypto.randomUUID();
    const request = new AbortController();
    controller.current = request;
    try {
      const outcome = await act<Result>(
        "practice.submit",
        {
          deckId: id,
          cursor,
          id: requestId.current,
          answer,
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
        request.signal,
      );
      request.signal.throwIfAborted();
      if (outcome.switchedTo)
        notify(`Used ${outcome.switchedTo} as the fallback connection.`, "fallback-" + requestId.current);
      setPendingResult(outcome);
    } catch (e) {
      if (!request.signal.aborted) {
        setError(errorText(e));
        setStale(e instanceof RequestError && e.status === 409);
        locked.current = false;
        setBusy(false);
      }
    }
  }
  async function switchToNoAI() {
    if (locked.current || !view?.card) return;
    locked.current = true;
    setBusy(true);
    try {
      await act("preferences", { mode: "none" });
      await load("resume", view.card);
    } catch (error) {
      setError(errorText(error));
      locked.current = false;
      setBusy(false);
    }
  }
  function enter(e: React.KeyboardEvent) {
    if (
      e.key !== "Enter" ||
      e.target instanceof HTMLAnchorElement ||
      (!(e.target instanceof HTMLTextAreaElement) && e.target !== next.current)
    )
      return;
    const n = e.nativeEvent;
    if (composing.current || n.isComposing || n.keyCode === 229) return;
    e.preventDefault();
    if (e.repeat || held.current || performance.now() - ended.current < 35) return;
    held.current = true;
    if (locked.current || stale) return;
    if (result) void load();
    else void submit();
  }
  const gradingFeedback =
    pendingResult?.grade.verdict ?? (view?.card && !result && error ? "request-error" : undefined);
  const answerFeedback =
    gradingFeedback === "correct" && pendingResult?.grade.feedback.length ? undefined : gradingFeedback;
  const numberedFeedback = (result?.grade.feedback.length ?? 0) > 1;

  return (
    <div
      className="practice-wrap"
      data-grading-feedback={gradingFeedback}
      style={{ "--grading-feedback-duration": `${gradingFeedbackDuration}ms` } as CSSProperties}
      onKeyDown={enter}
    >
      {gradingFeedback && <div className="grading-flash" aria-hidden="true" />}
      <div className="practice-top">
        <Link href="/">
          <ArrowLeft size={16} />
          Overview
        </Link>
        {view && (
          <span>
            <BookOpen size={16} />
            {view.name}
            {view.review ? " · Review" : ""}
          </span>
        )}
        <span>{view?.card ? `${view.completed + 1} / ${view.total}` : ""}</span>
      </div>
      {!view ? (
        <div className="empty" role="status">
          {error ? (
            <>
              <InlineError>{error}</InlineError>
              <button className="btn secondary" onClick={() => load()}>
                Reload practice
              </button>
            </>
          ) : (
            "Opening practice…"
          )}
        </div>
      ) : !view.card ? (
        <section className="practice-complete">
          <div className="complete-seal">
            <Check />
          </div>
          <h1>{view.review ? "Review complete" : "Deck complete"}</h1>
          <p>
            {view.completed} of {view.total} sentences completed.
          </p>
          <InlineError>{error}</InlineError>
          <div className="actions">
            {view.missed > 0 && (
              <button className="btn primary" disabled={busy} onClick={() => load("start")}>
                <RotateCcw size={16} />
                Review missed sentences
              </button>
            )}
            <Link href="/progress" className="btn secondary">
              View progress
            </Link>
            <Link href="/decks" className="textbtn">
              Your decks
            </Link>
          </div>
        </section>
      ) : (
        <section className={"exercise" + (result ? " graded" : "")}>
          <div className="exercise-prompt">
            <h1>{view.card.english}</h1>
          </div>
          <div className="exercise-answer">
            {result ? (
              <>
                <div className="original-answer" lang="ja">
                  {annotateAnswer(answer, result.grade.feedback).map((s, i) => (
                    <span key={i} className={s.markers.length ? "anchor" : undefined}>
                      {s.text}
                      {numberedFeedback && s.starts.map((m) => (
                        <sup key={m}>{m}</sup>
                      ))}
                    </span>
                  ))}
                </div>
                <div className="verdict" data-verdict={result.grade.verdict} role="status">
                  {result.grade.verdict === "correct" ? <CheckCircle2 /> : <XCircle />}
                  <strong>
                    {result.mode === "none"
                      ? result.grade.verdict === "correct"
                        ? "True"
                        : "False"
                      : result.grade.verdict === "correct"
                        ? "Correct"
                        : "Try again"}
                  </strong>
                </div>
                {result.grade.feedback.length > 0 && (
                  <ol className="feedback-list" role="list" aria-label="Feedback">
                    {result.grade.feedback.map((item, i) => {
                      const edit = item.replacement === "" ? item.quote : item.replacement;
                      return (
                        <li key={i}>
                          {numberedFeedback && (
                            <span className="marker" aria-hidden="true">{i + 1}.</span>
                          )}
                          <div>
                            <p>
                              {item.type === "tip" && (
                                <><strong className="feedback-tip">Tip</strong>{" "}</>
                              )}
                              {item.explanation}
                            </p>
                            {edit && !item.explanation.includes(edit) && (
                              <div className="feedback-edit">
                                {item.replacement === "" && "Remove "}
                                <span lang="ja">{edit}</span>
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
                <Button
                  ref={next}
                  disabled={busy}
                  onClick={(e) => {
                    if (e.detail < 2 && !locked.current) void load();
                  }}
                >
                  {result.grade.verdict === "correct" ? "Next" : "Retry"}
                  <CornerDownLeft size={15} />
                </Button>
              </>
            ) : (
              <>
                <label className="sr-only" htmlFor="translation">
                  Japanese translation
                </label>
                <textarea
                  ref={field}
                  id="translation"
                  rows={1}
                  lang="ja"
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  value={answer}
                  maxLength={2000}
                  placeholder="Type your Japanese translation"
                  readOnly={busy}
                  data-feedback={answerFeedback}
                  onChange={(e) => {
                    setAnswer(e.target.value);
                    requestId.current = "";
                    setError("");
                  }}
                  onCompositionStart={() => {
                    composing.current = true;
                  }}
                  onCompositionEnd={() => {
                    composing.current = false;
                    ended.current = performance.now();
                  }}
                />
                <InlineError>{error}</InlineError>
                <div className="actions centered">
                  {stale ? (
                    <button className="btn secondary" onClick={() => load("resume", view.card)}>
                      Reload sentence
                    </button>
                  ) : (
                    <Button
                      disabled={busy || !answer.trim()}
                      onClick={(e) => {
                        if (e.detail < 2) void submit();
                      }}
                    >
                      {busy && !pendingResult ? (
                        <>
                          <LoaderCircle className="spin" size={16} />
                          Grading…
                        </>
                      ) : (
                        <>
                          {error ? "Try grading again" : "Submit"}
                          <CornerDownLeft size={15} />
                        </>
                      )}
                    </Button>
                  )}
                  {error && !stale && view.mode !== "none" && (
                    <Button variant="outline" disabled={busy} onClick={switchToNoAI}>
                      Switch to No AI
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
