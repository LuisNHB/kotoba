import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { initialSchema } from "./initial-schema";

function connect() {
  const filename = process.env.KOTOBA_DB || "./data/study.sqlite";
  if (filename !== ":memory:") mkdirSync(dirname(resolve(filename)), { recursive: true, mode: 0o700 });
  const sql = new Database(filename);
  try {
    sql.pragma("busy_timeout = 5000");
    sql.pragma("journal_mode = WAL");
    sql.pragma("foreign_keys = ON");
    sql.transaction(() => {
      sql.exec(initialSchema);
      const columns = sql.prepare<[], { name: string }>("PRAGMA table_info(conversations)").all();
      if (!columns.some((column) => column.name === "mode")) {
        sql.exec("ALTER TABLE conversations ADD COLUMN mode TEXT NOT NULL DEFAULT 'type' CHECK(mode IN ('type','speak'))");
      }
      if (!columns.some((column) => column.name === "speech_provider")) {
        sql.exec("ALTER TABLE conversations ADD COLUMN speech_provider TEXT NOT NULL DEFAULT 'google' CHECK(speech_provider IN ('google','openai'))");
      }
    }).immediate();
    return sql;
  } catch (error) {
    sql.close();
    throw error;
  }
}
const shared = globalThis as typeof globalThis & { kotobaDb?: Database.Database };
export const sqlite = (shared.kotobaDb ??= connect());
export const db = drizzle(sqlite);
