import { randomUUID } from "node:crypto";
import { z } from "zod";
import { sqlite } from "./db";
import { ownedDeck } from "./decks";
import { settings } from "./accounts";
import {
  findReference,
  matchGrade,
  gradeInput,
  gradingPrefix,
  gradingSchema,
  validateGrade,
  type Answer,
  type Grade,
  type Mode,
} from "../content";
import { AppError, insist } from "../shared/errors";
import type { Cursor, PracticeStep, PracticeView, Result } from "../shared/types";
import { requestExternal } from "../providers";

type Active = { active_deck: string | null; active_review: string; epoch: number; mode: Mode };
type Exercise = {
  id: string;
  english: string;
  answers: string;
  revision: number;
  seq: number;
  passed: number;
};
type Attempt = {
  id: string;
  user_id: string;
  deck_id: string;
  card_id: string;
  revision: number;
  epoch: number;
  round: string;
  seq: number;
  original: string;
  result: string | null;
};
function active(uid: string) {
  return sqlite
    .prepare("SELECT active_deck,active_review,epoch,mode FROM users WHERE id=?")
    .get(uid) as Active;
}
function exercises(uid: string, deckId: string, round: string) {
  return sqlite
    .prepare(
      `SELECT c.id,c.english,c.answers,c.revision,COUNT(a.correct) seq,COALESCE(MAX(a.correct),0) passed
    FROM cards c JOIN decks d ON d.id=c.deck_id
    LEFT JOIN attempts a ON a.card_id=c.id AND a.round=? AND a.user_id=d.user_id AND a.correct IS NOT NULL
    WHERE d.user_id=? AND d.id=? AND (?='' OR EXISTS (SELECT 1 FROM review_cards r WHERE r.run_id=? AND r.card_id=c.id))
    GROUP BY c.id ORDER BY c.position`,
    )
    .all(round, uid, deckId, round, round) as Exercise[];
}
function missedCount(uid: string, deckId: string) {
  return (
    sqlite
      .prepare(
        "SELECT COUNT(DISTINCT card_id) n FROM attempts WHERE user_id=? AND deck_id=? AND round='' AND seq=0 AND correct=0",
      )
      .get(uid, deckId) as { n: number }
  ).n;
}
function matchesRound(state: Active, deckId: string, round: string) {
  return state && state.active_deck === deckId && state.active_review === round;
}
function makeView(uid: string, deckId: string, step?: PracticeStep): PracticeView {
  const { name } = ownedDeck(uid, deckId);
  const state = active(uid);
  const round = state.active_review;
  const rows = exercises(uid, deckId, round);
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
  const cursorFor = (exercise: Exercise): Cursor => ({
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
    missed: missedCount(uid, deckId),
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
  return sqlite
    .transaction(() => {
      if (step) return makeView(uid, deckId, step);
      ownedDeck(uid, deckId);
      const state = active(uid);
      let round = state.active_deck === deckId && review === "resume" ? state.active_review : "";
      if (review === "start") {
        insist(
          exercises(uid, deckId, "").every((c) => c.passed) && missedCount(uid, deckId) > 0,
          "Finish the deck to review missed sentences.",
        );
        round = randomUUID();
        sqlite
          .prepare("INSERT INTO review_runs (id,deck_id,started_at) VALUES (?,?,?)")
          .run(round, deckId, Date.now());
        sqlite
          .prepare(
            `INSERT INTO review_cards SELECT ?,card_id FROM attempts
        WHERE user_id=? AND deck_id=? AND round='' AND seq=0 AND correct=0`,
          )
          .run(round, uid, deckId);
      }
      if (
        review === "resume" &&
        state.active_deck !== deckId &&
        exercises(uid, deckId, "").every((c) => c.passed)
      ) {
        const latest = sqlite
          .prepare("SELECT id FROM review_runs WHERE deck_id=? ORDER BY started_at DESC,rowid DESC LIMIT 1")
          .get(deckId) as { id: string } | undefined;
        if (latest && exercises(uid, deckId, latest.id).some((c) => !c.passed)) round = latest.id;
      }
      if (state.active_deck !== deckId || state.active_review !== round) {
        sqlite
          .prepare("UPDATE users SET active_deck=?,active_review=?,epoch=epoch+1 WHERE id=?")
          .run(deckId, round, uid);
      }
      return makeView(uid, deckId);
    })
    .immediate();
}
function currentCard(uid: string, deckId: string, turn: Cursor) {
  const state = active(uid);
  insist(
    matchesRound(state, deckId, turn.round) && state.epoch === turn.epoch,
    "Practice changed. Reload the current sentence.",
    409,
  );
  const card = exercises(uid, deckId, turn.round).find((c) => c.id === turn.cardId);
  insist(
    card && card.revision === turn.revision && card.seq === turn.seq,
    "This sentence changed or was already graded. Reload it.",
    409,
  );
  return { card, mode: state.mode, answers: JSON.parse(card.answers) as Answer[] };
}
function stored(uid: string, id: string) {
  return sqlite.prepare("SELECT * FROM attempts WHERE id=? AND user_id=?").get(id, uid) as
    Attempt | undefined;
}
function attemptCursor(row: Attempt): Cursor {
  return { cardId: row.card_id, revision: row.revision, seq: row.seq, epoch: row.epoch, round: row.round };
}
function readStoredResult(stored: string): Result {
  const { kind, mode, grade, switchedTo, localizedFeedback } =
    JSON.parse(stored) as Result & { localizedFeedback?: true };
  // Older results may contain reference answers or feedback that rewrites the sentence.
  return {
    kind,
    mode,
    grade: localizedFeedback ? grade : { ...grade, feedback: [] },
    ...(switchedTo ? { switchedTo } : {}),
  };
}
function finish(uid: string, id: string, result: Result & { mode: Mode }) {
  return sqlite
    .transaction(() => {
      const row = stored(uid, id);
      insist(row, "The submission expired. Reload the sentence.", 409);
      if (row.result) return readStoredResult(row.result);
      currentCard(uid, row.deck_id, attemptCursor(row));
      sqlite
        .prepare("UPDATE attempts SET mode=?,correct=?,result=? WHERE id=? AND user_id=?")
        .run(
          result.mode,
          result.grade.verdict === "correct" ? 1 : 0,
          JSON.stringify({ ...result, localizedFeedback: true }),
          id,
          uid,
        );
      return result;
    })
    .immediate();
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
  const prepared = sqlite
    .transaction(() => {
      const prev = stored(uid, storageId);
      if (prev) {
        insist(
          prev.original === answer &&
            prev.deck_id === deckId &&
            JSON.stringify(attemptCursor(prev)) ===
              JSON.stringify({
                cardId: cursor.cardId,
                revision: cursor.revision,
                seq: cursor.seq,
                epoch: cursor.epoch,
                round: cursor.round,
              }),
          "This submission has already been used.",
          409,
        );
        if (prev.result) return { saved: readStoredResult(prev.result) };
      }
      const { card, mode, answers } = currentCard(uid, deckId, cursor);
      if (!prev) {
        sqlite
          .prepare("DELETE FROM attempts WHERE user_id=? AND correct IS NULL AND created_at<?")
          .run(uid, Date.now() - 3600 * 1000);
        sqlite
          .prepare(
            `INSERT INTO attempts(id,user_id,deck_id,card_id,revision,epoch,round,seq,mode,original,local_day,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .run(
            storageId,
            uid,
            deckId,
            card.id,
            card.revision,
            cursor.epoch,
            cursor.round,
            cursor.seq,
            mode,
            answer,
            localDay(timeZone),
            Date.now(),
          );
      }
      const hit = findReference(answers, answer);
      if (mode === "none" || hit) {
        const grade: Grade =
          mode === "none" ? { verdict: hit ? "correct" : "retry", feedback: [] } : matchGrade(hit!, answers);
        return {
          saved: finish(uid, storageId, {
            kind: "result",
            mode,
            grade,
          }),
        };
      }
      const prefs = settings(uid);
      return {
        selected: prefs.selectedConnection,
        system: gradingPrefix(prefs.teaching),
        input: gradeInput(card.english, answers, answer),
        answers,
      };
    })
    .immediate();
  if (prepared.saved) return prepared.saved;
  const { system, input, selected, answers } = prepared;
  const inflight = flights.get(storageId);
  if (inflight) return inflight;
  const run = (async () => {
    const validate = (value: unknown) => validateGrade(value, answer, answers);
    const response = await grader(uid, {
      task: "grade",
      system,
      input,
      schema: gradingSchema,
      validate,
      connectionId: selected ?? undefined,
    });
    signal?.throwIfAborted();
    return finish(uid, storageId, {
      kind: "result",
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
