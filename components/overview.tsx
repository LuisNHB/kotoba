import Image from "next/image";
import Link from "next/link";
import { BookOpen, Play, Layers3, LibraryBig, Check, Keyboard, Mic } from "lucide-react";
import type { DeckSummary } from "@/src/shared/types";
export function Level({ level }: { level: string }) {
  return <span className="level">{level}</span>;
}
export function Meter({ done, total }: { done: number; total: number }) {
  return (
    <progress
      className="meter"
      value={done}
      max={total || 1}
      aria-label={`${done} of ${total} sentences complete`}
    />
  );
}
export function DeckRows({ decks }: { decks: DeckSummary[] }) {
  return (
    <div className="deck-list">
      {decks.map((deck) => (
        <div className="deck-row" key={deck.id}>
          <div className="deck-glyph">
            <Layers3 />
          </div>
          <div className="row-title">
            <div className="title-line">
              <Link href={`/decks/${deck.id}`}>{deck.name}</Link>
              <Level level={deck.difficulty} />
            </div>
            <p>{deck.description}</p>
          </div>
          <div className="row-progress">
            <span>
              {deck.completed}/{deck.total} completed
            </span>
            <Meter done={deck.completed} total={deck.total} />
          </div>
          <Link className="btn secondary compact" href={`/practice/${deck.id}`}>
            {deck.completed === deck.total ? <Check size={15} /> : <Play size={15} />}{" "}
            {deck.completed === deck.total ? "Review" : "Practice"}
          </Link>
        </div>
      ))}
    </div>
  );
}
export function Feature({ deck }: { deck: DeckSummary }) {
  return (
    <section className="feature">
      <div className="feature-content">
        <div className="eyebrow">
          <BookOpen size={15} />
          {deck.completed === deck.total
            ? "Completed deck"
            : deck.attempted
              ? "Continue practice"
              : "Start practicing"}
        </div>
        <h2>{deck.name}</h2>
        <p>{deck.description}</p>
        <div className="feature-meta">
          <Level level={deck.difficulty} />
          <span>{deck.total} sentences</span>
          <span className="meta-dot">·</span>
          <span>{deck.completed} completed</span>
        </div>
        <Link className="btn primary" href={`/practice/${deck.id}`}>
          <Play size={16} fill="currentColor" />
          {deck.completed === deck.total
            ? "Open completed deck"
            : deck.attempted
              ? "Continue practice"
              : "Start practice"}
        </Link>
      </div>
      <div className="feature-art">
        <Image
          src="/fuji-at-dawn.webp"
          alt="Mount Fuji reflected in a lake at dawn"
          fill
          sizes="(max-width: 700px) 100vw, 45vw"
          fetchPriority="high"
        />
      </div>
    </section>
  );
}
export function EmptyDecks() {
  return (
    <section className="empty">
      <div className="section-icon">
        <LibraryBig />
      </div>
      <h2>Your deck shelf is empty</h2>
      <div className="actions">
        <Link className="btn primary" href="/decks">
          Manage decks
        </Link>
      </div>
    </section>
  );
}

export function ConversationFeature() {
  return (
    <section className="feature conversation-feature" aria-labelledby="conversation-feature-title">
      <div className="feature-art">
        <Image
          src="/riverside-at-dawn.webp"
          alt="A wooden footbridge over a river in a Japanese village at dawn"
          fill
          sizes="(max-width: 540px) 100vw, (max-width: 1200px) 43vw, 500px"
        />
      </div>
      <div className="feature-content">
        <h2 id="conversation-feature-title">Conversation</h2>
        <div className="actions">
          <Link className="btn primary" href="/conversation">
            <Keyboard aria-hidden="true" /> Type
          </Link>
          <button type="button" className="btn secondary" title="Voice practice is coming later" disabled>
            <Mic aria-hidden="true" /> Speak
          </button>
        </div>
      </div>
    </section>
  );
}
