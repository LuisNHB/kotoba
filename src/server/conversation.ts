import { and, asc, desc, eq, isNotNull, or } from "drizzle-orm";
import { conversationRequest } from "../content/conversation";
import type { Difficulty } from "../content";
import { listConnections, requestExternal } from "../providers";
import { insist } from "../shared/errors";
import type { ConversationMode, ConversationResponse, ConversationStarter, ConversationTurn, ConversationView, SpeechProvider } from "../shared/types";
import { db } from "./db";
import { providerCall } from "./http";
import { conversations, conversationTurns } from "./schema";

const summary = { id: conversations.id, topic: conversations.topic, difficulty: conversations.difficulty };
const turns = {
  id: conversationTurns.id,
  position: conversationTurns.position,
  message: conversationTurns.message,
  reply: conversationTurns.reply,
  feedback: conversationTurns.feedback,
};
type Database = Pick<typeof db, "select">;
type Setup = {
  id: string; topic: string; difficulty: Difficulty; starter: ConversationStarter; mode: ConversationMode; speechProvider?: SpeechProvider;
};
type Submission = { conversationId: string; id: string; revision: number; message: string | null };

function owned(uid: string, id: string) {
  return and(eq(conversations.userId, uid), eq(conversations.id, id));
}

export function listConversations(uid: string, mode: ConversationMode) {
  return db.select(summary).from(conversations).where(and(eq(conversations.userId, uid), eq(conversations.mode, mode)))
    .orderBy(desc(conversations.updatedAt), desc(conversations.id)).all();
}

export function hasConversationConnection(uid: string) {
  return listConnections(uid).some((connection) => connection.enabled && connection.status === "ready");
}

export function readConversation(uid: string, id: string): ConversationView | undefined {
  return db.transaction((tx) => {
    const row = tx.select().from(conversations).where(owned(uid, id)).get();
    if (!row) return;
    return {
      id: row.id, topic: row.topic, difficulty: row.difficulty, starter: row.starter, mode: row.mode,
      speechProvider: row.speechProvider, revision: row.revision,
      turns: tx.select(turns).from(conversationTurns).where(and(
        eq(conversationTurns.conversationId, id),
        or(isNotNull(conversationTurns.reply), eq(conversationTurns.position, row.revision)),
      )).orderBy(asc(conversationTurns.position)).all(),
    };
  });
}

export function requireSpokenConversation(uid: string, id: string) {
  const chat = db.select({ mode: conversations.mode, speechProvider: conversations.speechProvider })
    .from(conversations).where(owned(uid, id)).get();
  insist(chat?.mode === "speak", "Speaking conversation not found.", 404);
  return chat.speechProvider;
}

export function readSpokenReply(conversationId: string, id: string) {
  const turn = db.select({ reply: conversationTurns.reply }).from(conversationTurns).where(and(
    eq(conversationTurns.conversationId, conversationId), eq(conversationTurns.id, id),
  )).get();
  insist(turn?.reply, "This reply is unavailable.", 404);
  return turn.reply;
}

export function createConversation(uid: string, setup: Setup) {
  const speechProvider = setup.mode === "speak" ? setup.speechProvider ?? "google" : "google";
  return db.transaction((tx) => {
    tx.insert(conversations).values({ ...setup, speechProvider, userId: uid, updatedAt: Date.now() }).onConflictDoNothing().run();
    const row = tx.select().from(conversations).where(owned(uid, setup.id)).get();
    insist(row && row.topic === setup.topic && row.difficulty === setup.difficulty &&
      row.starter === setup.starter && row.mode === setup.mode && row.speechProvider === speechProvider,
      "This conversation could not be created. Try again.", 409);
    return { id: row.id };
  }, { behavior: "immediate" });
}

function savedTurn(database: Database, submission: Submission) {
  const saved = database.select(turns).from(conversationTurns).where(and(
    eq(conversationTurns.conversationId, submission.conversationId), eq(conversationTurns.id, submission.id),
  )).get();
  if (saved) {
    insist(saved.message === submission.message && saved.position === submission.revision + 1,
      "This message has already been submitted.", 409);
  }
  return saved;
}

function recentHistory(id: string) {
  const rows = db.select({ message: conversationTurns.message, reply: conversationTurns.reply })
    .from(conversationTurns).where(and(eq(conversationTurns.conversationId, id), isNotNull(conversationTurns.reply)))
    .orderBy(desc(conversationTurns.position)).limit(20).all();
  const history: typeof rows = [];
  let length = 0;
  for (const turn of rows) {
    length += (turn.message?.length ?? 0) + (turn.reply?.length ?? 0);
    if (length > 12_000) break;
    history.push(turn);
  }
  return history.reverse();
}

const staleConversation = "This conversation changed in another tab. Reload it to continue.";
const flights = new Map<string, { submission: Submission; result: Promise<ConversationResponse> }>();

function saveTurn(uid: string, submission: Submission, turn: ConversationTurn) {
  return db.transaction((tx) => {
    const saved = savedTurn(tx, submission);
    if (saved) return saved;
    const updated = tx.update(conversations).set({ revision: turn.position, updatedAt: Date.now() })
      .where(and(owned(uid, submission.conversationId), eq(conversations.revision, submission.revision))).run();
    insist(updated.changes, staleConversation, 409);
    tx.insert(conversationTurns).values({ ...turn, conversationId: submission.conversationId }).run();
    return turn;
  }, { behavior: "immediate" });
}

export async function submitConversationTurn(
  uid: string, submission: Submission, connectionId: string | undefined, signal: AbortSignal,
): Promise<ConversationResponse> {
  const { conversationId, id, revision, message } = submission;
  const chat = db.select().from(conversations).where(owned(uid, conversationId)).get();
  insist(chat, "Conversation not found.", 404);
  const saved = savedTurn(db, submission);
  if (saved) return { turn: saved };
  insist(chat.revision === revision, staleConversation, 409);
  insist((message === null) === (chat.starter === "ai" && revision === 0), "Reload the conversation to continue.", 409);
  const running = flights.get(conversationId);
  if (running) {
    insist(running.submission.id === id && running.submission.revision === revision && running.submission.message === message,
      "A message is already being checked. Try again when it finishes.", 409);
    return running.result;
  }

  const job = conversationRequest(chat.topic, chat.difficulty, recentHistory(conversationId), message);
  const result = (async () => {
    const response = await providerCall(() => requestExternal(uid, { ...job, connectionId, signal }));
    signal.throwIfAborted();
    const turn = saveTurn(uid, submission, { id, position: revision + 1, message, ...response.value });
    return { turn, ...(response.switchedTo && { switchedTo: response.switchedTo }) };
  })();
  flights.set(conversationId, { submission, result });
  try {
    return await result;
  } finally {
    flights.delete(conversationId);
  }
}
