import { and, asc, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "./db";
import { decks, cards, generatedJobs, users, attempts } from "./schema";
import { deckVersion, validateDeck, validateGeneratedDeck, type Deck, type Difficulty } from "../content";
import { insist } from "../shared/errors";
import type { DeckSummary, DayCount, EditorDeck } from "../shared/types";

export function ownedDeck(uid: string, id: string, database: Pick<typeof db, "select"> = db) {
  const row = database.select().from(decks).where(and(eq(decks.id, id), eq(decks.userId, uid))).get();
  insist(row, "Deck not found.", 404);
  return row;
}

export function readDeck(uid: string, id: string, database: Pick<typeof db, "select"> = db): EditorDeck {
  const deck = ownedDeck(uid, id, database);
  return {
    id,
    version: deck.version,
    schemaVersion: deckVersion,
    name: deck.name,
    description: deck.description,
    difficulty: deck.difficulty,
    cards: database.select({ id: cards.id, english: cards.english, answers: cards.answers })
      .from(cards).where(eq(cards.deckId, id)).orderBy(asc(cards.position)).all(),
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

function insertDeck(database: Pick<typeof db, "insert">, uid: string, deck: Deck) {
  const id = randomUUID();
  database.insert(decks).values({
    id, userId: uid, name: deck.name, description: deck.description, difficulty: deck.difficulty, createdAt: Date.now(),
  }).run();
  deck.cards.forEach((card, position) => {
    database.insert(cards).values({ ...card, id: randomUUID(), deckId: id, position }).run();
  });
  return id;
}

export function importDeck(uid: string, value: unknown, database: Pick<typeof db, "transaction"> = db) {
  const deck = validateDeck(value);
  return database.transaction((tx) => insertDeck(tx, uid, deck));
}

export function saveGeneratedDeck(
  uid: string, spec: { id: string; difficulty: Difficulty; count: number }, value: unknown,
) {
  const deck = validateGeneratedDeck(value, spec);
  const job = and(eq(generatedJobs.userId, uid), eq(generatedJobs.id, spec.id));
  return db.transaction((tx) => {
    const prior = tx.select({ deckId: generatedJobs.deckId }).from(generatedJobs).where(job).get();
    if (prior) {
      insist(prior.deckId, "The generated deck was deleted.", 409);
      return prior.deckId;
    }
    const deckId = insertDeck(tx, uid, deck);
    tx.insert(generatedJobs).values({ userId: uid, id: spec.id, deckId }).run();
    return deckId;
  }, { behavior: "immediate" });
}

export function updateDeck(uid: string, id: string, value: unknown, ids: (string | null)[], version: number) {
  const deck = validateDeck(value);
  insist(Array.isArray(ids) && ids.length === deck.cards.length, "The card list changed. Reload the editor.");
  return db.transaction((tx) => {
    const existing = readDeck(uid, id, tx);
    insist(existing.version === version, "This deck changed in another tab. Reopen it before saving.", 409);
    const old = new Map(existing.cards.map((card) => [card.id!, card]));
    const savedCards = deck.cards.map((card, position) => {
      const cardId = ids[position];
      if (cardId === null) {
        const newId = randomUUID();
        tx.insert(cards).values({ ...card, id: newId, deckId: id, position }).run();
        return { ...card, id: newId };
      }
      const previous = old.get(cardId);
      insist(previous, "Unknown or repeated card in this deck.");
      old.delete(cardId);
      const changed = card.english !== previous.english || JSON.stringify(card.answers) !== JSON.stringify(previous.answers);
      tx.update(cards).set({ ...card, position, ...(changed ? { revision: sql`${cards.revision} + 1` } : {}) })
        .where(and(eq(cards.id, cardId), eq(cards.deckId, id))).run();
      return { ...card, id: cardId };
    });
    for (const cardId of old.keys()) {
      tx.delete(cards).where(and(eq(cards.deckId, id), eq(cards.id, cardId))).run();
    }
    tx.update(decks).set({
      name: deck.name, description: deck.description, difficulty: deck.difficulty, version: version + 1,
    }).where(and(eq(decks.id, id), eq(decks.userId, uid))).run();
    return { ...deck, id, version: version + 1, cards: savedCards };
  }, { behavior: "immediate" });
}

export function deleteDeck(uid: string, id: string) {
  db.transaction((tx) => {
    const { changes } = tx.delete(decks).where(and(eq(decks.id, id), eq(decks.userId, uid))).run();
    insist(changes, "Deck not found.", 404);
    tx.update(users).set({ activeDeck: null, activeReview: "", epoch: sql`${users.epoch}+1` })
      .where(and(eq(users.id, uid), eq(users.activeDeck, id))).run();
  }, { behavior: "immediate" });
}

export function catalogue(uid: string): DeckSummary[] {
  return db.all<DeckSummary>(sql`WITH scores AS (
    SELECT card_id,MAX(correct) completed,MAX(CASE WHEN seq=0 THEN correct ELSE 0 END) first_correct
    FROM ${attempts} WHERE user_id=${uid} AND round='' AND correct IS NOT NULL GROUP BY card_id
  ) SELECT d.id,d.name,d.description,d.difficulty,COUNT(c.id) total,COUNT(s.card_id) attempted,
    COALESCE(SUM(s.completed),0) completed, COALESCE(SUM(s.first_correct),0) firstCorrect
    FROM ${decks} d LEFT JOIN ${cards} c ON c.deck_id=d.id LEFT JOIN scores s ON s.card_id=c.id
    WHERE d.user_id=${uid} GROUP BY d.id ORDER BY d.created_at,d.id`);
}

export function history(uid: string): DayCount[] {
  return db.all<DayCount>(sql`WITH passes AS (
    SELECT local_day day,deck_id deckId,ROW_NUMBER() OVER (PARTITION BY card_id ORDER BY seq) pass
    FROM ${attempts} WHERE user_id=${uid} AND round='' AND correct=1
  ) SELECT day,deckId,COUNT(*) count FROM passes WHERE pass=1 GROUP BY day,deckId ORDER BY day`);
}
