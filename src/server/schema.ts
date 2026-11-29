import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import type { Answer, Difficulty, Mode } from "../content";

export const users = sqliteTable("users", {
  id: text().primaryKey(),
  username: text().notNull(),
  passwordHash: text("password_hash").notNull(),
  mode: text().$type<Mode>().notNull().default("none"),
  onboarded: integer({ mode: "boolean" }).notNull().default(false),
  theme: text().$type<"light" | "dark">().notNull().default("light"),
  teaching: text(),
  promptRevision: integer("prompt_revision").notNull().default(1),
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
