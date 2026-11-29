import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { and, eq, sql } from "drizzle-orm";
import { db, sqlite } from "./db";
import { users } from "./schema";
import { importDeck } from "./decks";
import { defaultTeaching, starterDeck } from "../content";
import { insist } from "../shared/errors";
import type { Settings } from "../shared/types";

export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const life = 14 * 24 * 60 * 60 * 1000;
const hashOptions = { memoryCost: 65536, timeCost: 3, parallelism: 1 };
let dummy: Promise<string> | undefined;
export function createInvite() {
  const token = randomBytes(24).toString("base64url");
  sqlite.prepare("DELETE FROM invites WHERE expires<=?").run(Date.now());
  sqlite.prepare("INSERT INTO invites VALUES (?,?)").run(digest(token), Date.now() + 24 * 3600 * 1000);
  return token;
}
export async function register(username: string, password: string, invite: string) {
  const name = username.trim();
  insist(
    /^[\p{L}\p{N}_-]{2,40}$/u.test(name),
    "Use 2–40 letters, numbers, dashes or underscores for your username.",
  );
  insist(password.length >= 12 && password.length <= 256, "Choose a password with 12–256 characters.");
  const key = digest(invite);
  insist(
    sqlite.prepare("SELECT 1 FROM invites WHERE digest=? AND expires>?").get(key, Date.now()),
    "This invite is invalid or has expired.",
  );
  const passwordHash = await hash(password, hashOptions);
  return sqlite
    .transaction(() => {
      insist(
        sqlite.prepare("DELETE FROM invites WHERE digest=? AND expires>?").run(key, Date.now()).changes === 1,
        "This invite has already been used.",
      );
      insist(
        !db.select({ id: users.id }).from(users).where(eq(users.username, name)).get(),
        "That username is already in use.",
      );
      const id = randomUUID();
      db.insert(users).values({ id, username: name, passwordHash }).run();
      importDeck(id, starterDeck);
      return id;
    })
    .immediate();
}
export function throttle(key: string, max: number) {
  const now = Date.now(),
    bucket = digest(key);
  const attempts = sqlite
    .transaction(() => {
      sqlite.prepare("DELETE FROM login_limits WHERE expires<=?").run(now);
      return (
        sqlite
          .prepare(
            `INSERT INTO login_limits VALUES (?,1,?) ON CONFLICT(bucket)
      DO UPDATE SET attempts=attempts+1 RETURNING attempts`,
          )
          .get(bucket, now + 10 * 60 * 1000) as { attempts: number }
      ).attempts;
    })
    .immediate();
  insist(attempts <= max, "Too many attempts. Try again in ten minutes.", 429);
}
export async function authenticate(username: string, password: string) {
  const name = username.trim().toLowerCase();
  throttle("username:" + name, 12);
  const user = db.select().from(users).where(eq(users.username, username.trim())).get();
  const target = user?.passwordHash ?? (await (dummy ??= hash(randomBytes(32), hashOptions)));
  const valid = await verify(target, password);
  insist(valid && user, "The username or password is incorrect.", 401);
  sqlite.prepare("DELETE FROM login_limits WHERE bucket=?").run(digest("username:" + name));
  return user.id;
}
export function newSession(uid: string) {
  const token = randomBytes(32).toString("base64url");
  const expires = Date.now() + life;
  sqlite.prepare("DELETE FROM sessions WHERE expires<=?").run(Date.now());
  sqlite.prepare("INSERT INTO sessions VALUES (?,?,?)").run(digest(token), uid, expires);
  return { token, expires };
}
export function settings(uid: string): Settings {
  const row = db
    .select({
      id: users.id,
      username: users.username,
      mode: users.mode,
      theme: users.theme,
      onboarded: users.onboarded,
      teaching: users.teaching,
      promptRevision: users.promptRevision,
      selectedConnection: users.selectedConnection,
    })
    .from(users)
    .where(eq(users.id, uid))
    .get();
  insist(row, "Sign in to continue.", 401);
  return { ...row, teaching: row.teaching ?? defaultTeaching };
}
export function changePreferences(
  uid: string,
  patch: Partial<Pick<Settings, "mode" | "theme" | "selectedConnection">>,
) {
  if (patch.mode !== undefined)
    insist(["none", "local", "external"].includes(patch.mode), "Choose a valid grading mode.");
  if (patch.theme !== undefined) insist(["light", "dark"].includes(patch.theme), "Choose a valid theme.");
  if (patch.selectedConnection)
    insist(
      sqlite
        .prepare(
          "SELECT 1 FROM provider_connections WHERE id=? AND user_id=? AND enabled=1 AND status='ready'",
        )
        .get(patch.selectedConnection, uid),
      "Choose an enabled connection.",
    );
  if (patch.mode === "external")
    insist(
      sqlite
        .prepare("SELECT 1 FROM provider_connections WHERE user_id=? AND enabled=1 AND status='ready'")
        .get(uid),
      "Connect a provider first.",
    );
  db.update(users)
    .set({
      ...patch,
      ...(patch.mode ? { onboarded: true } : {}),
      ...(patch.mode !== undefined || patch.selectedConnection !== undefined
        ? { epoch: sql`${users.epoch}+1` }
        : {}),
    })
    .where(eq(users.id, uid))
    .run();
}
export function saveTeaching(uid: string, value: string | null) {
  insist(
    value === null || (typeof value === "string" && value.trim().length > 0 && value.length <= 8000),
    "Enter teaching instructions of up to 8,000 characters.",
  );
  db.update(users)
    .set({ teaching: value, promptRevision: sql`${users.promptRevision}+1`, epoch: sql`${users.epoch}+1` })
    .where(eq(users.id, uid))
    .run();
}
export function lookupSession(token: string | undefined) {
  if (!token || token.length !== 43) return null;
  const sessionHash = digest(token);
  const record = sqlite
    .prepare("SELECT user_id FROM sessions WHERE digest=? AND expires>?")
    .get(sessionHash, Date.now()) as { user_id: string } | undefined;
  return record ? { user: settings(record.user_id), sessionHash } : null;
}
export function revokeSession(hash: string, uid: string) {
  sqlite
    .transaction(() => {
      sqlite.prepare("DELETE FROM sessions WHERE digest=? AND user_id=?").run(hash, uid);
      sqlite.prepare("DELETE FROM oauth_states WHERE session_hash=? AND user_id=?").run(hash, uid);
      db.update(users)
        .set({ epoch: sql`${users.epoch}+1` })
        .where(and(eq(users.id, uid)))
        .run();
    })
    .immediate();
}
