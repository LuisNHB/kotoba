"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Sparkles } from "lucide-react";
import { type Deck, type Difficulty, deckDifficulties, validateGeneratedDeck } from "@/src/content";
import type { PublicConnection } from "@/src/providers/types";
import { act, errorText } from "@/src/shared/client";
import { batchSize } from "@/src/shared/generation";
import { InlineError, notify } from "./ui/feedback";
export function Generator({ connections }: { connections: PublicConnection[] }) {
  const [status, setStatus] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [value, setValue] = useState("");
  const active = useRef<AbortController | null>(null),
    retry = useRef<{ key: string; deck: Deck; id: string } | null>(null),
    router = useRouter();
  useEffect(() => () => active.current?.abort(), []);
  const choices = connections
    .filter((c) => c.enabled && c.status === "ready")
    .flatMap((c) =>
      c.modelChoices.map((m) => ({ value: JSON.stringify([c.id, m.id]), label: c.name + " · " + m.label })),
    );
  const selected = value || choices[0]?.value || "";
  async function generate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (active.current || !selected) return;
    const fields = new FormData(e.currentTarget),
      topic = String(fields.get("topic")),
      difficulty = fields.get("difficulty") as Difficulty,
      count = Number(fields.get("count"));
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    const key = JSON.stringify([topic, difficulty, count, selected]);
    try {
      let saved = retry.current?.key === key ? retry.current : null;
      if (!saved) {
        let aggregate: Deck | undefined;
        const switched = new Set<string>();
        const [connectionId, model] = JSON.parse(selected) as [string, string];
        for (let start = 0; start < count; start += batchSize) {
          controller.signal.throwIfAborted();
          setStatus(`Writing and checking sentences ${start + 1}–${Math.min(start + batchSize, count)} of ${count}…`);
          const { deck, switchedTo } = await act<{ deck: Deck; switchedTo?: string }>(
            "generate.batch",
            {
              topic,
              difficulty,
              count: Math.min(batchSize, count - start),
              previous: aggregate?.cards.map((c) => c.english) ?? [],
              connectionId,
              model,
            },
            controller.signal,
          );
          if (switchedTo) switched.add(switchedTo);
          aggregate = aggregate ? { ...aggregate, cards: [...aggregate.cards, ...deck.cards] } : deck;
        }
        if (switched.size) notify("Used " + [...switched].join(", ") + " as fallback.", "generate-fallback");
        const deck = validateGeneratedDeck(aggregate, { difficulty, count });
        saved = { key, deck, id: crypto.randomUUID() };
        retry.current = saved;
      }
      controller.signal.throwIfAborted();
      setStatus("Saving your deck…");
      const result = await act<{ id: string }>(
        "generate.finish",
        { deck: saved.deck, id: saved.id, count, difficulty },
        controller.signal,
      );
      notify("Generated deck saved.");
      router.push("/decks/" + result.id);
    } catch (e) {
      if (!controller.signal.aborted) setError(errorText(e));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        setStatus("");
      }
    }
  }
  return (
    <div className="page-wrap narrow">
      <Link href="/decks" className="backlink">
        <ArrowLeft size={16} />
        Your decks
      </Link>
      <div className="page-heading">
        <h1>Generate a deck</h1>
        <p>Choose a topic and model. Each sentence is checked before the deck joins your library.</p>
      </div>
      <form className="panel" onSubmit={generate}>
        <label>
          Topic
          <input
            name="topic"
            maxLength={400}
            placeholder="e.g. Ordering at a neighbourhood café"
            required
            disabled={busy}
          />
        </label>
        <div className="form-grid">
          <label>
            Difficulty
            <select name="difficulty" disabled={busy}>
              {deckDifficulties.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </label>
          <label>
            Sentence count
            <input type="number" name="count" min={1} max={100} required defaultValue={10} disabled={busy} />
          </label>
        </div>
        <label>
          Generator model
          <select
            value={selected}
            onChange={(e) => setValue(e.target.value)}
            disabled={!choices.length || busy}
          >
            {!choices.length && <option value="">No available models</option>}
            {choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        {!choices.length ? (
          <p className="help">
            Connect a provider in{" "}
            <Link className="textbtn" href="/settings#connections">
              Settings
            </Link>{" "}
            to generate a deck.
          </p>
        ) : (
          <p className="help">
            Generation uses this model independently of your grading mode. Enabled external fallbacks can use
            paid credits.
          </p>
        )}
        <div className="actions">
          <button className="btn primary" disabled={!choices.length || busy}>
            <Sparkles />
            {busy ? "Generating…" : "Generate deck"}
          </button>
        </div>
        {status && <p role="status">{status}</p>}
        <InlineError>{error}</InlineError>
      </form>
    </div>
  );
}
