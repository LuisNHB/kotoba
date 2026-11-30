import { and, asc, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db, sqlite } from "./db";
import { decks, cards, users } from "./schema";
import { deckVersion, validateDeck, type Deck } from "../content";
import { insist } from "../shared/errors";
import type { DeckSummary, DayCount, EditorDeck } from "../shared/types";

export function ownedDeck(uid: string, id: string) {
  const row = db
    .select()
    .from(decks)
    .where(and(eq(decks.id, id), eq(decks.userId, uid)))
    .get();
  insist(row, "Deck not found.", 404);
  return row;
}
export function readDeck(uid: string, id: string): EditorDeck {
  const deck = ownedDeck(uid, id);
  return {
    id,
    version: deck.version,
    schemaVersion: deckVersion,
    name: deck.name,
    description: deck.description,
    difficulty: deck.difficulty,
    cards: db
      .select({ id: cards.id, english: cards.english, answers: cards.answers })
      .from(cards)
      .where(eq(cards.deckId, id))
      .orderBy(asc(cards.position))
      .all(),
  };
}
export function exportDeck(uid: string, id: string): Deck {
  const { name, description, difficulty, cards: rows } = readDeck(uid, id);
  return {
    schemaVersion: deckVersion,
    name,
    description,
    difficulty,
    cards: rows.map(({ english, answers }) => ({ english, answers })),
  };
}
export function importDeck(uid: string, value: unknown): string {
  const deck = validateDeck(value);
  return sqlite.transaction(() => {
    const id = randomUUID();
    db.insert(decks)
      .values({
        id,
        userId: uid,
        name: deck.name,
        description: deck.description,
        difficulty: deck.difficulty,
        createdAt: Date.now(),
      })
      .run();
    deck.cards.forEach((card, position) =>
      db
        .insert(cards)
        .values({ ...card, id: randomUUID(), deckId: id, position })
        .run(),
    );
    return id;
  })();
}
export function updateDeck(uid: string, id: string, value: unknown, ids: (string | null)[], version: number) {
  const deck = validateDeck(value);
  insist(Array.isArray(ids) && ids.length === deck.cards.length, "The card list changed. Reload the editor.");
  sqlite
    .transaction(() => {
      const existing = readDeck(uid, id);
      insist(existing.version === version, "This deck changed in another tab. Reopen it before saving.", 409);
      const old = new Map(existing.cards.map((card) => [card.id!, card]));
      const kept = new Set<string>();
      deck.cards.forEach((card, position) => {
        const cardId = ids[position];
        if (cardId === null) {
          db.insert(cards)
            .values({ ...card, id: randomUUID(), deckId: id, position })
            .run();
          return;
        }
        const previous = old.get(cardId);
        insist(previous && !kept.has(cardId), "Unknown or repeated card in this deck.");
        kept.add(cardId);
        const changed =
          card.english !== previous.english ||
          JSON.stringify(card.answers) !== JSON.stringify(previous.answers);
        db.update(cards)
          .set({ ...card, position, ...(changed ? { revision: sql`${cards.revision} + 1` } : {}) })
          .where(and(eq(cards.id, cardId), eq(cards.deckId, id)))
          .run();
      });
      for (const cardId of old.keys())
        if (!kept.has(cardId))
          db.delete(cards)
            .where(and(eq(cards.deckId, id), eq(cards.id, cardId)))
            .run();
      db.update(decks)
        .set({
          name: deck.name,
          description: deck.description,
          difficulty: deck.difficulty,
          version: version + 1,
        })
        .where(and(eq(decks.id, id), eq(decks.userId, uid)))
        .run();
    })
    .immediate();
}
export function deleteDeck(uid: string, id: string) {
  sqlite
    .transaction(() => {
      ownedDeck(uid, id);
      db.delete(decks)
        .where(and(eq(decks.id, id), eq(decks.userId, uid)))
        .run();
      db.update(users)
        .set({ activeDeck: null, activeReview: "", epoch: sql`${users.epoch}+1` })
        .where(and(eq(users.id, uid), eq(users.activeDeck, id)))
        .run();
    })
    .immediate();
}
export function catalogue(uid: string): DeckSummary[] {
  return sqlite
    .prepare(
      `WITH scores AS (
    SELECT card_id,MAX(correct) completed,MAX(CASE WHEN seq=0 THEN correct ELSE 0 END) first_correct
    FROM attempts WHERE user_id=? AND round='' AND correct IS NOT NULL GROUP BY card_id
  ) SELECT d.id,d.name,d.description,d.difficulty,COUNT(c.id) total,COUNT(s.card_id) attempted,
    COALESCE(SUM(s.completed),0) completed, COALESCE(SUM(s.first_correct),0) firstCorrect
    FROM decks d LEFT JOIN cards c ON c.deck_id=d.id LEFT JOIN scores s ON s.card_id=c.id
    WHERE d.user_id=? GROUP BY d.id ORDER BY d.created_at,d.id`,
    )
    .all(uid, uid) as DeckSummary[];
}
export function history(uid: string): DayCount[] {
  return sqlite
    .prepare(
      `WITH passes AS (
    SELECT local_day day,deck_id deckId,ROW_NUMBER() OVER (PARTITION BY card_id ORDER BY seq) pass
    FROM attempts WHERE user_id=? AND round='' AND correct=1
  ) SELECT day,deckId,COUNT(*) count FROM passes WHERE pass=1 GROUP BY day,deckId ORDER BY day`,
    )
    .all(uid) as DayCount[];
}
