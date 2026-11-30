"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, ArrowUp, ArrowDown, Download, Plus, Save, Trash2, Play, ListOrdered } from "lucide-react";
import { answerRegisters, deckDifficulties, deckVersion } from "@/src/content/schemas";
import type { Answer, Card, Difficulty, Register } from "@/src/content/types";
import type { EditorDeck } from "@/src/shared/types";
import { act, errorText } from "@/src/shared/client";
import { Decision, InlineError, notify } from "./ui/feedback";
const blankAnswer = (): Answer => ({ text: "", register: "polite", tip: null });
const blankCard = (): Card => ({ english: "", answers: [blankAnswer()] });
const blankDeck: EditorDeck = {
  schemaVersion: deckVersion,
  name: "",
  description: "",
  difficulty: "N5",
  cards: [blankCard()],
};
function move<T>(items: T[], from: number, to: number) {
  const copy = [...items];
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item);
  return copy;
}
export function Editor({ initial = blankDeck }: { initial?: EditorDeck }) {
  const [deck, setDeck] = useState(initial),
    [index, select] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [deleting, setDeleting] = useState(false);
  const router = useRouter(),
    card = deck.cards[index];
  function setCard(change: Partial<Card>) {
    setDeck({ ...deck, cards: deck.cards.map((c, i) => (i === index ? { ...c, ...change } : c)) });
  }
  function setAnswer(i: number, patch: Partial<Answer>) {
    setCard({ answers: card.answers.map((a, n) => (n === i ? { ...a, ...patch } : a)) });
  }
  function addCard() {
    setDeck({ ...deck, cards: [...deck.cards, blankCard()] });
    select(deck.cards.length);
  }
  function reorderCard(to: number) {
    setDeck({ ...deck, cards: move(deck.cards, index, to) });
    select(to);
  }
  async function save() {
    setBusy(true);
    setError("");
    const content = {
      schemaVersion: deckVersion,
      name: deck.name,
      difficulty: deck.difficulty,
      description: deck.description,
      cards: deck.cards.map((c) => ({ english: c.english, answers: c.answers })),
    };
    try {
      const res = deck.id
        ? await act<{ id: string }>("deck.save", {
            id: deck.id,
            version: deck.version,
            ids: deck.cards.map((c) => c.id ?? null),
            deck: content,
          })
        : await act<{ id: string }>("deck.import", { deck: content });
      notify("Deck saved.");
      if (!deck.id) router.replace("/decks/" + res.id);
      else {
        const response = await act<EditorDeck>("deck.read", { id: res.id });
        setDeck(response);
      }
      router.refresh();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    try {
      await act("deck.delete", { id: deck.id });
      notify("Deck deleted.");
      router.replace("/decks");
      router.refresh();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  return (
    <div className="page-wrap editor">
      <Link href="/decks" className="backlink">
        <ArrowLeft size={16} />
        Your decks
      </Link>
      <div className="heading-with-actions">
        <div>
          <div className="eyebrow">Deck editor</div>
          <h1>{initial.id ? deck.name || "Untitled deck" : "Create a deck"}</h1>
        </div>
        <div className="actions">
          {deck.id && (
            <>
              <Link className="btn secondary" href={`/practice/${deck.id}`}>
                <Play />
                Practice
              </Link>
              <a className="btn secondary" href={`/api/decks/${deck.id}/export`} download>
                <Download />
                Download JSON
              </a>
            </>
          )}
          <button className="btn primary" onClick={save} disabled={busy}>
            <Save />
            Save deck
          </button>
        </div>
      </div>
      <InlineError>{error}</InlineError>
      <section className="panel">
        <h2>Deck details</h2>
        <div className="form-grid">
          <label>
            Deck name
            <input
              value={deck.name}
              maxLength={120}
              onChange={(e) => setDeck({ ...deck, name: e.target.value })}
            />
          </label>
          <label>
            Difficulty
            <select
              value={deck.difficulty}
              onChange={(e) => setDeck({ ...deck, difficulty: e.target.value as Difficulty })}
            >
              {deckDifficulties.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Description
          <input
            value={deck.description}
            maxLength={480}
            onChange={(e) => setDeck({ ...deck, description: e.target.value })}
          />
        </label>
      </section>
      <div className="editor-layout">
        <aside className="panel card-nav">
          <div className="section-heading">
            <div className="icon-title">
              <ListOrdered />
              <h2>Sentences</h2>
            </div>
            <span>{deck.cards.length}</span>
          </div>
          <ol>
            {deck.cards.map((c, i) => (
              <li key={c.id ?? i}>
                <button aria-current={i === index ? "step" : undefined} onClick={() => select(i)}>
                  <span>{i + 1}</span>
                  {c.english || "New sentence"}
                </button>
              </li>
            ))}
          </ol>
          <button className="btn secondary wide" onClick={addCard}>
            <Plus />
            Add sentence
          </button>
        </aside>
        <section className="panel card-editor">
          <div className="section-heading">
            <h2>Sentence {index + 1}</h2>
            <div className="actions tight">
              <button
                className="iconbtn"
                title="Move sentence up"
                aria-label="Move sentence up"
                disabled={index === 0}
                onClick={() => reorderCard(index - 1)}
              >
                <ArrowUp />
              </button>
              <button
                className="iconbtn"
                title="Move sentence down"
                aria-label="Move sentence down"
                disabled={index === deck.cards.length - 1}
                onClick={() => reorderCard(index + 1)}
              >
                <ArrowDown />
              </button>
              <button
                className="iconbtn"
                aria-label="Remove sentence"
                disabled={deck.cards.length === 1}
                onClick={() => {
                  setDeck({ ...deck, cards: deck.cards.filter((_, i) => i !== index) });
                  select(Math.min(index, deck.cards.length - 2));
                }}
              >
                <Trash2 />
              </button>
            </div>
          </div>
          <label>
            English sentence
            <textarea rows={2} value={card.english} onChange={(e) => setCard({ english: e.target.value })} />
          </label>
          <h3>Accepted Japanese answers</h3>
          <p className="help">
            The first answer is the preferred example. Put alternative spellings and phrasing in their own
            entries.
          </p>
          {card.answers.map((a, i) => (
            <div key={i} className="variant">
              <div className="section-heading">
                <strong>Answer {i + 1}</strong>
                <div className="actions tight">
                  <button
                    className="iconbtn"
                    aria-label={`Move answer ${i + 1} up`}
                    disabled={i === 0}
                    onClick={() => setCard({ answers: move(card.answers, i, i - 1) })}
                  >
                    <ArrowUp />
                  </button>
                  <button
                    className="iconbtn"
                    aria-label={`Move answer ${i + 1} down`}
                    disabled={i === card.answers.length - 1}
                    onClick={() => setCard({ answers: move(card.answers, i, i + 1) })}
                  >
                    <ArrowDown />
                  </button>
                  <button
                    className="iconbtn"
                    aria-label={`Remove answer ${i + 1}`}
                    disabled={card.answers.length === 1}
                    onClick={() => setCard({ answers: card.answers.filter((_, n) => n !== i) })}
                  >
                    <Trash2 />
                  </button>
                </div>
              </div>
              <label>
                Japanese answer {i + 1}
                <input lang="ja" value={a.text} onChange={(e) => setAnswer(i, { text: e.target.value })} />
              </label>
              <div className="form-grid variant-fields">
                <label>
                  Register
                  <select
                    value={a.register}
                    onChange={(e) => setAnswer(i, { register: e.target.value as Register })}
                  >
                    {answerRegisters.map((register) => (
                      <option value={register} key={register}>
                        {register[0].toUpperCase() + register.slice(1)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Tip <span className="optional">(optional)</span>
                  <input
                    value={a.tip ?? ""}
                    onChange={(e) => setAnswer(i, { tip: e.target.value || null })}
                  />
                </label>
              </div>
            </div>
          ))}
          <button
            className="btn secondary"
            onClick={() => setCard({ answers: [...card.answers, blankAnswer()] })}
          >
            <Plus />
            Add answer
          </button>
        </section>
      </div>
      {deck.id && (
        <button className="textbtn destructive" disabled={busy} onClick={() => setDeleting(true)}>
          <Trash2 size={16} />
          Delete deck
        </button>
      )}
      <Decision
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this deck?"
        description={`“${deck.name}” and its practice history will be removed from your account.`}
        confirm="Delete deck"
        danger
        onConfirm={remove}
      />
    </div>
  );
}
