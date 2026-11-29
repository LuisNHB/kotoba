import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import * as schema from "./schema";

function connect() {
  const filename = process.env.KOTOBA_DB || "./data/kotoba.sqlite";
  if (filename !== ":memory:") mkdirSync(dirname(resolve(filename)), { recursive: true, mode: 0o700 });
  const sql = new Database(filename);
  sql.pragma("busy_timeout = 5000");
  sql.pragma("journal_mode = WAL");
  sql.pragma("foreign_keys = ON");
  return sql;
}
const shared = globalThis as typeof globalThis & { kotobaDb?: Database.Database };
export const sqlite = (shared.kotobaDb ??= connect());
export const db = drizzle(sqlite, { schema });
export function migrate() {
  const directory = resolve("migrations");
  sqlite.exec("CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY)");
  sqlite
    .transaction(() => {
      for (const filename of readdirSync(directory)
        .filter((f) => f.endsWith(".sql"))
        .sort()) {
        if (sqlite.prepare("SELECT 1 FROM migrations WHERE name=?").get(filename)) continue;
        sqlite.exec(readFileSync(join(directory, filename), "utf8"));
        sqlite.prepare("INSERT INTO migrations VALUES (?)").run(filename);
      }
    })
    .immediate();
}
