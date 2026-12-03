import { sqliteTable, text, integer, primaryKey } from "drizzle-orm/sqlite-core";
import type { Answer, Difficulty, Feedback, Mode } from "../content";
import type { ConnectionStatus, ProviderKind } from "../providers/types";
import type { ConversationMode, ConversationStarter, SpeechProvider } from "../shared/types";

export const users = sqliteTable("users", {
  id: text().primaryKey(),
  username: text().notNull(),
  passwordHash: text("password_hash").notNull(),
  mode: text().$type<Mode>().notNull().default("none"),
  onboarded: integer({ mode: "boolean" }).notNull().default(false),
  theme: text().$type<"light" | "dark">().notNull().default("light"),
  selectedConnection: text("selected_connection"),
  activeDeck: text("active_deck"),
  activeReview: text("active_review").notNull().default(""),
  epoch: integer().notNull().default(0),
});
export const decks = sqliteTable("decks", {
  id: text().primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text().notNull(),
  description: text().notNull(),
  difficulty: text().$type<Difficulty>().notNull(),
  version: integer().notNull().default(1),
  createdAt: integer("created_at").notNull(),
});
export const cards = sqliteTable("cards", {
  id: text().primaryKey(),
  deckId: text("deck_id")
    .notNull()
    .references(() => decks.id, { onDelete: "cascade" }),
  position: integer().notNull(),
  english: text().notNull(),
  answers: text({ mode: "json" }).$type<Answer[]>().notNull(),
  revision: integer().notNull().default(1),
});

export const sessions = sqliteTable("sessions", {
  digest: text().primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expires: integer().notNull(),
});

export const loginLimits = sqliteTable("login_limits", {
  bucket: text().primaryKey(),
  attempts: integer().notNull(),
  expires: integer().notNull(),
});

export const attempts = sqliteTable("attempts", {
  id: text().primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  cardId: text("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
  revision: integer().notNull(),
  epoch: integer().notNull(),
  round: text().notNull(),
  seq: integer().notNull(),
  mode: text().$type<Mode>().notNull(),
  original: text().notNull(),
  localDay: text("local_day").notNull(),
  createdAt: integer("created_at").notNull(),
  correct: integer({ mode: "boolean" }),
  result: text(),
});

export const reviewRuns = sqliteTable("review_runs", {
  id: text().primaryKey(),
  deckId: text("deck_id").notNull().references(() => decks.id, { onDelete: "cascade" }),
  startedAt: integer("started_at").notNull().default(0),
});

export const reviewCards = sqliteTable("review_cards", {
  runId: text("run_id").notNull().references(() => reviewRuns.id, { onDelete: "cascade" }),
  cardId: text("card_id").notNull().references(() => cards.id, { onDelete: "cascade" }),
}, (table) => [primaryKey({ columns: [table.runId, table.cardId] })]);

export const providerConnections = sqliteTable("provider_connections", {
  id: text().primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text().$type<ProviderKind>().notNull(),
  name: text().notNull(),
  model: text().notNull(),
  models: text().notNull(),
  enabled: integer({ mode: "boolean" }).notNull().default(true),
  position: integer().notNull(),
  secret: text().notNull(),
  status: text().$type<ConnectionStatus>().notNull().default("ready"),
});

export const generatedJobs = sqliteTable("generated_jobs", {
  id: text().notNull(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  deckId: text("deck_id").references(() => decks.id, { onDelete: "set null" }),
}, (table) => [primaryKey({ columns: [table.userId, table.id] })]);

export const conversations = sqliteTable("conversations", {
  id: text().primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  topic: text().notNull(),
  difficulty: text().$type<Difficulty>().notNull(),
  starter: text().$type<ConversationStarter>().notNull(),
  mode: text().$type<ConversationMode>().notNull().default("type"),
  speechProvider: text("speech_provider").$type<SpeechProvider>().notNull().default("google"),
  revision: integer().notNull().default(0),
  updatedAt: integer("updated_at").notNull(),
});

export const conversationTurns = sqliteTable("conversation_turns", {
  conversationId: text("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  position: integer().notNull(),
  id: text().notNull(),
  message: text(),
  reply: text(),
  feedback: text({ mode: "json" }).$type<Feedback[]>().notNull(),
}, (table) => [primaryKey({ columns: [table.conversationId, table.position] })]);
