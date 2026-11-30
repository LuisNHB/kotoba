import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, asc, count, countDistinct, desc, eq, exists, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { db } from "./db";
import { attempts, cards, decks, reviewCards, reviewRuns, users } from "./schema";
import { ownedDeck } from "./decks";
import {
  findReference,
  matchGrade,
  gradeInput,
  gradingPrefix,
  gradingSchema,
  validateGrade,
  type Grade,
} from "../content";
import { AppError, insist } from "../shared/errors";
import type { Cursor, PracticeStep, PracticeView, Result } from "../shared/types";
import { requestExternal } from "../providers";

type Database = Pick<typeof db, "select" | "update">;
type Attempt = typeof attempts.$inferSelect;

function active(database: Database, uid: string) {
  const state = database.select({
    deckId: users.activeDeck,
    round: users.activeReview,
    epoch: users.epoch,
    mode: users.mode,
    selectedConnection: users.selectedConnection,
  }).from(users).where(eq(users.id, uid)).get();
  insist(state, "Sign in to continue.", 401);
  return state;
}
type Active = ReturnType<typeof active>;

function exercises(database: Database, uid: string, deckId: string, round: string, cardId?: string) {
  return database.select({
    id: cards.id,
    english: cards.english,
    answers: sql<string>`${cards.answers}`,
    revision: cards.revision,
    seq: count(attempts.correct),
    passed: sql<number>`coalesce(max(${attempts.correct}), 0)`,
  }).from(cards)
    .innerJoin(decks, and(eq(decks.id, cards.deckId), eq(decks.userId, uid)))
    .leftJoin(attempts, and(
      eq(attempts.cardId, cards.id), eq(attempts.round, round), eq(attempts.userId, uid), isNotNull(attempts.correct),
    ))
    .where(and(
      eq(decks.id, deckId),
      cardId ? eq(cards.id, cardId) : undefined,
      round ? exists(database.select({ cardId: reviewCards.cardId }).from(reviewCards).where(and(
        eq(reviewCards.runId, round), eq(reviewCards.cardId, cards.id),
      ))) : undefined,
    )).groupBy(cards.id).orderBy(asc(cards.position));
}

function firstMisses(uid: string, deckId: string) {
  return and(
    eq(attempts.userId, uid), eq(attempts.deckId, deckId), eq(attempts.round, ""),
    eq(attempts.seq, 0), eq(attempts.correct, false),
  );
}

function missedCount(database: Database, uid: string, deckId: string) {
  return database.select({ n: countDistinct(attempts.cardId) })
    .from(attempts).where(firstMisses(uid, deckId)).get()!.n;
}

function matchesRound(state: Active, deckId: string, round: string) {
  return state.deckId === deckId && state.round === round;
}

function makeView(database: Database, uid: string, deckId: string, name: string, state: Active, step?: PracticeStep): PracticeView {
  const { round } = state;
  const rows = exercises(database, uid, deckId, round).all();
  let index = rows.findIndex((card) => !card.passed);
  if (step) {
    // Navigation issues a fresh cursor when grading preferences change.
    insist(matchesRound(state, deckId, step.cursor.round), "Practice changed. Reload the current sentence.", 409);
    const from = rows.findIndex((card) => card.id === step.cursor.cardId && card.revision === step.cursor.revision);
    insist(from >= 0, "This sentence changed. Reload it.", 409);
    if (step.direction === "continue") {
      const later = rows.findIndex((card, i) => i > from && !card.passed);
      if (later >= 0) index = later;
    } else {
      index = from + { previous: -1, next: 1, retry: 0 }[step.direction];
      insist(index >= 0 && index < rows.length, "There is no sentence in that direction.", 409);
    }
  }
  const card = rows[index];
  const last = rows.at(-1);
  const cursorFor = (exercise: (typeof rows)[number]): Cursor => ({
    cardId: exercise.id,
    revision: exercise.revision,
    seq: exercise.seq,
    epoch: state.epoch,
    round,
  });
  return {
    deckId,
    name,
    mode: state.mode,
    review: !!round,
    total: rows.length,
    completed: rows.filter((c) => c.passed).length,
    missed: missedCount(database, uid, deckId),
    card: card
      ? {
          english: card.english,
          cursor: cursorFor(card),
          position: index + 1,
          passed: Boolean(card.passed),
        }
      : null,
    completionCursor: !card && last ? cursorFor(last) : null,
  };
}
export function openPractice(
  uid: string,
  deckId: string,
  review: "start" | "resume" | "original" = "resume",
  step?: PracticeStep,
): PracticeView {
  return db.transaction((tx) => {
    const { name } = ownedDeck(uid, deckId, tx);
    const state = active(tx, uid);
    if (step) return makeView(tx, uid, deckId, name, state, step);
    let round = state.deckId === deckId && review === "resume" ? state.round : "";
    if (review === "start") {
      insist(
        exercises(tx, uid, deckId, "").all().every((c) => c.passed) && missedCount(tx, uid, deckId) > 0,
        "Finish the deck to review missed sentences.",
      );
      round = randomUUID();
      tx.insert(reviewRuns).values({ id: round, deckId, startedAt: Date.now() }).run();
      tx.insert(reviewCards).select(tx.select({
        runId: sql<string>`${round}`.as("run_id"),
        cardId: attempts.cardId,
      }).from(attempts).where(firstMisses(uid, deckId))).run();
    }
    if (review === "resume" && state.deckId !== deckId && exercises(tx, uid, deckId, "").all().every((c) => c.passed)) {
      const latest = tx.select({ id: reviewRuns.id }).from(reviewRuns).where(eq(reviewRuns.deckId, deckId))
        .orderBy(desc(reviewRuns.startedAt), sql`rowid desc`).get();
      if (latest && exercises(tx, uid, deckId, latest.id).all().some((c) => !c.passed)) round = latest.id;
    }
    if (!matchesRound(state, deckId, round)) {
      state.epoch++;
      state.deckId = deckId;
      state.round = round;
      tx.update(users).set({ activeDeck: deckId, activeReview: round, epoch: state.epoch })
        .where(eq(users.id, uid)).run();
    }
    return makeView(tx, uid, deckId, name, state);
  }, { behavior: "immediate" });
}

function currentCard(database: Database, uid: string, deckId: string, turn: Cursor) {
  const state = active(database, uid);
  insist(
    matchesRound(state, deckId, turn.round) && state.epoch === turn.epoch,
    "Practice changed. Reload the current sentence.",
    409,
  );
  const card = exercises(database, uid, deckId, turn.round, turn.cardId).get();
  insist(
    card && card.revision === turn.revision && card.seq === turn.seq,
    "This sentence changed or was already graded. Reload it.",
    409,
  );
  return { card, mode: state.mode, selected: state.selectedConnection };
}

function ownedAttempt(uid: string, id: string) {
  return and(eq(attempts.id, id), eq(attempts.userId, uid));
}

function stored(database: Database, uid: string, id: string) {
  return database.select().from(attempts).where(ownedAttempt(uid, id)).get();
}

function attemptCursor(row: Attempt): Cursor {
  return { cardId: row.cardId, revision: row.revision, seq: row.seq, epoch: row.epoch, round: row.round };
}

function readStoredResult(stored: string): Result {
  const { mode, grade, switchedTo, localizedFeedback } =
    JSON.parse(stored) as Result & { localizedFeedback?: true };
  // Older results may contain reference answers or feedback that rewrites the sentence.
  return {
    mode,
    grade: localizedFeedback ? grade : { ...grade, feedback: [] },
    ...(switchedTo ? { switchedTo } : {}),
  };
}
function writeResult(database: Database, uid: string, id: string, result: Result) {
  database.update(attempts).set({
    correct: result.grade.verdict === "correct",
    result: JSON.stringify({ ...result, localizedFeedback: true }),
  }).where(ownedAttempt(uid, id)).run();
  return result;
}

function finish(uid: string, id: string, result: Result) {
  return db.transaction((tx) => {
    const row = stored(tx, uid, id);
    insist(row, "The submission expired. Reload the sentence.", 409);
    if (row.result) return readStoredResult(row.result);
    currentCard(tx, uid, row.deckId, attemptCursor(row));
    return writeResult(tx, uid, id, result);
  }, { behavior: "immediate" });
}
function localDay(timeZone: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(Date.now());
  } catch {
    throw new AppError("Choose a valid time zone on this device.");
  }
}
type Submission = { deckId: string; cursor: Cursor; id: string; answer: string; timeZone: string };
type Grader = (
  uid: string,
  job: {
    system: string;
    input: string;
    schema: object;
    validate: (v: unknown) => Grade;
    task: "grade";
    connectionId?: string;
  },
) => Promise<{ value: Grade; switchedTo?: string }>;
const flights = new Map<string, Promise<Result>>();
export async function submitAnswer(
  uid: string,
  submission: Submission,
  grader: Grader = requestExternal,
  signal?: AbortSignal,
): Promise<Result> {
  const { deckId, cursor, id, answer, timeZone } = submission;
  insist(
    typeof answer === "string" && answer.trim().length > 0 && answer.length <= 2000,
    "Enter an answer of up to 2,000 characters.",
  );
  insist(
    typeof id === "string" && z.uuid().safeParse(id).success && cursor && typeof cursor === "object",
    "Invalid submission.",
  );
  // Namespace client idempotency IDs by authenticated account.
  const storageId = uid + ":" + id;
  const prepared = db.transaction((tx) => {
    const prev = stored(tx, uid, storageId);
    if (prev) {
      insist(
        prev.original === answer && prev.deckId === deckId &&
        prev.cardId === cursor.cardId && prev.revision === cursor.revision && prev.seq === cursor.seq &&
        prev.epoch === cursor.epoch && prev.round === cursor.round,
        "This submission has already been used.",
        409,
      );
      if (prev.result) return { saved: readStoredResult(prev.result) };
    }
    const { card, mode, selected } = currentCard(tx, uid, deckId, cursor);
    if (!prev) {
      const now = Date.now();
      tx.delete(attempts).where(and(
        eq(attempts.userId, uid), isNull(attempts.correct), lt(attempts.createdAt, now - 3600 * 1000),
      )).run();
      tx.insert(attempts).values({
        id: storageId, userId: uid, deckId, cardId: card.id, revision: card.revision,
        epoch: cursor.epoch, round: cursor.round, seq: cursor.seq, mode,
        original: answer, localDay: localDay(timeZone), createdAt: now,
      }).run();
    }
    const answers: (typeof cards.$inferSelect)["answers"] = JSON.parse(card.answers);
    const hit = findReference(answers, answer);
    if (mode === "none" || hit) {
      const grade: Grade =
        mode === "none" ? { verdict: hit ? "correct" : "retry", feedback: [] } : matchGrade(hit!, answers);
      return { saved: writeResult(tx, uid, storageId, { mode, grade }) };
    }
    return {
      selected,
      input: gradeInput(card.english, answers, answer),
      answers,
    };
  }, { behavior: "immediate" });
  if (prepared.saved) return prepared.saved;
  const { input, selected, answers } = prepared;
  const inflight = flights.get(storageId);
  if (inflight) return inflight;
  const run = (async () => {
    const validate = (value: unknown) => validateGrade(value, answer, answers);
    const response = await grader(uid, {
      task: "grade",
      system: gradingPrefix,
      input,
      schema: gradingSchema,
      validate,
      connectionId: selected ?? undefined,
    });
    signal?.throwIfAborted();
    return finish(uid, storageId, {
      mode: "external",
      grade: validate(response.value),
      ...(response.switchedTo ? { switchedTo: response.switchedTo } : {}),
    });
  })();
  flights.set(storageId, run);
  try {
    return await run;
  } finally {
    flights.delete(storageId);
  }
}
