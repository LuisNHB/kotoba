import Image from "next/image";
import Link from "next/link";
import { BookOpen, Play, Plus, Layers3, LibraryBig, Check } from "lucide-react";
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
            {deck.completed === deck.total ? "Review" : "Practise"}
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
              : "Start practising"}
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
      <p>Create a deck, import a Deck v1 file, or generate one with a connected model.</p>
      <div className="actions">
        <Link className="btn primary" href="/decks/new">
          <Plus size={17} />
          Create deck
        </Link>
        <Link className="btn secondary" href="/decks?import=1">
          Import JSON
        </Link>
        <Link className="btn secondary" href="/decks/generate">
          Generate deck
        </Link>
      </div>
    </section>
  );
}
