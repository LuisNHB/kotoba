import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { initialSchema } from "./initial-schema";
import * as schema from "./schema";

function connect() {
  const filename = process.env.KOTOBA_DB || "./data/study.sqlite";
  if (filename !== ":memory:") mkdirSync(dirname(resolve(filename)), { recursive: true, mode: 0o700 });
  const sql = new Database(filename);
  try {
    sql.pragma("busy_timeout = 5000");
    sql.pragma("journal_mode = WAL");
    sql.pragma("foreign_keys = ON");
    sql.transaction(() => sql.exec(initialSchema)).immediate();
    return sql;
  } catch (error) {
    sql.close();
    throw error;
  }
}
const shared = globalThis as typeof globalThis & { kotobaDb?: Database.Database };
export const sqlite = (shared.kotobaDb ??= connect());
export const db = drizzle(sqlite, { schema });
