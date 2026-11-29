"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Sparkles } from "lucide-react";
import { type Deck, type Difficulty, deckDifficulties, validateGeneratedDeck } from "@/src/content";
import type { Settings } from "@/src/shared/types";
import type { PublicConnection } from "@/src/providers/types";
import { act, errorText } from "@/src/shared/client";
import { batchSize, generateBatch } from "@/src/shared/generation";
import { InlineError, notify } from "./ui/feedback";
export function Generator({ user, connections }: { user: Settings; connections: PublicConnection[] }) {
  const [local, setLocal] = useState(false),
    [status, setStatus] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [value, setValue] = useState("");
  const active = useRef<AbortController | null>(null),
    retry = useRef<{ key: string; deck: Deck; id: string } | null>(null),
    router = useRouter();
  useEffect(() => {
    let live = true;
    void import("@/src/local")
      .then((m) => m.getLocalStatus(user.id))
      .then((s) => {
        if (live) setLocal(s.cached && s.consented && s.supported);
      })
      .catch(() => {});
    return () => {
      live = false;
      active.current?.abort();
    };
  }, [user.id]);
  const choices = connections
    .filter((c) => c.enabled && c.status === "ready")
    .flatMap((c) =>
      c.modelChoices.map((m) => ({ value: JSON.stringify([c.id, m.id]), label: c.name + " · " + m.label })),
    );
  if (local) choices.push({ value: "local", label: "Qwen3 4B Instruct · This device" });
  const selected = value || choices[0]?.value || "";
  async function generate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (active.current) return;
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
        for (let start = 0; start < count; start += batchSize) {
          controller.signal.throwIfAborted();
          setStatus(
            `Writing and checking sentences ${start + 1}–${Math.min(start + batchSize, count)} of ${count}…`,
          );
          const spec = {
            topic,
            difficulty,
            count: Math.min(batchSize, count - start),
            previous: aggregate?.cards.map((c) => c.english) ?? [],
          };
          let deck: Deck;
          if (selected === "local") {
            const { runLocal } = await import("@/src/local");
            deck = await generateBatch(spec, async (job, validate) => {
              controller.signal.throwIfAborted();
              return validate(
                await runLocal({
                  ...job,
                  owner: user.id,
                  revision: "deck-v1",
                  signal: controller.signal,
                  maxTokens: job.task === "generate" ? 2500 : 650,
                }),
              );
            });
          } else {
            const [connectionId, model] = JSON.parse(selected) as [string, string];
            const reply = await act<{ deck: Deck; switchedTo?: string }>(
              "generate.batch",
              { ...spec, connectionId, model },
              controller.signal,
            );
            deck = reply.deck;
            if (reply.switchedTo) switched.add(reply.switchedTo);
          }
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
            Connect a provider or install a local model in{" "}
            <Link className="textbtn" href="/settings">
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
