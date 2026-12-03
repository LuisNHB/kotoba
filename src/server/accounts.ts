import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { and, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { db } from "./db";
import { loginLimits, providerConnections, sessions, users } from "./schema";
import { importDeck } from "./decks";
import { starterDeck } from "../content";
import { supportedProviders } from "../providers/plan-config";
import { insist } from "../shared/errors";
import type { Settings } from "../shared/types";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const life = 14 * 24 * 60 * 60 * 1000;
const hashOptions = { memoryCost: 65536, timeCost: 3, parallelism: 1 };
let dummy: Promise<string> | undefined;

export async function register(username: string, password: string) {
  const name = username.trim();
  insist(
    /^[\p{L}\p{N}_-]{2,40}$/u.test(name),
    "Use 2–40 letters, numbers, dashes or underscores for your username.",
  );
  insist(password.length >= 12 && password.length <= 256, "Choose a password with 12–256 characters.");
  const passwordHash = await hash(password, hashOptions);
  return db.transaction((tx) => {
    insist(
      !tx.select({ id: users.id }).from(users).where(eq(users.username, name)).get(),
      "That username is already in use.",
    );
    const id = randomUUID();
    tx.insert(users).values({ id, username: name, passwordHash }).run();
    importDeck(id, starterDeck, tx);
    return id;
  }, { behavior: "immediate" });
}

export function throttle(key: string, max: number) {
  const now = Date.now();
  const bucket = digest(key);
  const { attempts } = db.transaction((tx) => {
    tx.delete(loginLimits).where(lte(loginLimits.expires, now)).run();
    return tx.insert(loginLimits).values({ bucket, attempts: 1, expires: now + 10 * 60 * 1000 })
      .onConflictDoUpdate({ target: loginLimits.bucket, set: { attempts: sql`${loginLimits.attempts}+1` } })
      .returning({ attempts: loginLimits.attempts }).get();
  }, { behavior: "immediate" });
  insist(attempts <= max, "Too many attempts. Try again in ten minutes.", 429);
}

export async function authenticate(username: string, password: string) {
  const name = username.trim();
  const bucket = "username:" + name.toLowerCase();
  throttle(bucket, 12);
  const user = db.select({ id: users.id, passwordHash: users.passwordHash })
    .from(users).where(eq(users.username, name)).get();
  const target = user?.passwordHash ?? (await (dummy ??= hash(randomBytes(32), hashOptions)));
  const valid = await verify(target, password);
  insist(valid && user, "The username or password is incorrect.", 401);
  db.delete(loginLimits).where(eq(loginLimits.bucket, digest(bucket))).run();
  return user.id;
}

export function newSession(uid: string) {
  const token = randomBytes(32).toString("base64url");
  const now = Date.now();
  const expires = now + life;
  db.delete(sessions).where(lte(sessions.expires, now)).run();
  db.insert(sessions).values({ digest: digest(token), userId: uid, expires }).run();
  return { token, expires };
}

const settingFields = {
  id: users.id,
  username: users.username,
  mode: users.mode,
  theme: users.theme,
  onboarded: users.onboarded,
  selectedConnection: users.selectedConnection,
};

export function settings(uid: string): Settings {
  const row = db.select(settingFields).from(users).where(eq(users.id, uid)).get();
  insist(row, "Sign in to continue.", 401);
  return row;
}

export function changePreferences(
  uid: string,
  patch: Partial<Pick<Settings, "mode" | "theme" | "selectedConnection">>,
) {
  if (patch.mode !== undefined)
    insist(patch.mode === "none" || patch.mode === "external", "Choose a valid grading mode.");
  if (patch.theme !== undefined) insist(["light", "dark"].includes(patch.theme), "Choose a valid theme.");
  if (patch.selectedConnection || patch.mode === "external") {
    const ready = db.select({ id: providerConnections.id }).from(providerConnections).where(and(
      eq(providerConnections.userId, uid),
      eq(providerConnections.enabled, true),
      eq(providerConnections.status, "ready"),
      inArray(providerConnections.kind, supportedProviders()),
      patch.selectedConnection ? eq(providerConnections.id, patch.selectedConnection) : undefined,
    )).get();
    insist(ready, patch.selectedConnection ? "Choose an enabled connection." : "Connect a provider first.");
  }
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

export function lookupSession(token: string | undefined) {
  if (!token || token.length !== 43) return null;
  const sessionHash = digest(token);
  const row = db.select({ ...settingFields, activeDeck: users.activeDeck }).from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.digest, sessionHash), gt(sessions.expires, Date.now()))).get();
  if (!row) return null;
  const { activeDeck, ...user } = row;
  return { user, sessionHash, activeDeck };
}

export function revokeSession(hash: string, uid: string) {
  db.transaction((tx) => {
    tx.delete(sessions).where(and(eq(sessions.digest, hash), eq(sessions.userId, uid))).run();
    tx.update(users).set({ epoch: sql`${users.epoch}+1` }).where(eq(users.id, uid)).run();
  }, { behavior: "immediate" });
}
