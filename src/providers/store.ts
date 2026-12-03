import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db } from "@/src/server/db";
import { providerConnections } from "@/src/server/schema";
import { seal, unseal } from "./crypto";
import { supportedProviders } from "./plan-config";
import {
  connectionNameLimit,
  type ConnectionStatus,
  type ModelChoice,
  type PlanSecret,
  ProviderError,
  type ProviderKind,
  type PublicConnection,
} from "./types";

export type ConnectionRow = typeof providerConnections.$inferSelect;
type ConnectionIdentity = Pick<ConnectionRow, "userId" | "id" | "kind">;
const supportedKind = () => inArray(providerConnections.kind, supportedProviders());

export function connectionFilter(userId: string, id: string) {
  return and(eq(providerConnections.userId, userId), eq(providerConnections.id, id), supportedKind());
}

export function connectionRow(userId: string, id: string) {
  const row = db.select().from(providerConnections).where(connectionFilter(userId, id)).get();
  if (!row) throw new ProviderError("Connection not found.");
  return row;
}

export function retiredConnection(userId: string, id: string) {
  return db.select({ id: providerConnections.id }).from(providerConnections).where(and(
    eq(providerConnections.userId, userId),
    eq(providerConnections.id, id),
    notInArray(providerConnections.kind, supportedProviders()),
  )).get();
}

export function connectionRows(userId: string) {
  return db.select().from(providerConnections)
    .where(and(eq(providerConnections.userId, userId), supportedKind()))
    .orderBy(asc(providerConnections.position), asc(providerConnections.id)).all();
}

export function catalog(row: ConnectionRow): ModelChoice[] {
  return JSON.parse(row.models);
}

function publicConnection(row: ConnectionRow): PublicConnection {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    model: row.model,
    models: catalog(row).map(({ id, label }) => ({ id, label })),
    enabled: row.enabled,
    status: row.status,
    maskedSecret: row.kind !== "chatgpt" && row.status === "ready" ? "••••••••" : "",
  };
}

export function listConnections(userId: string) {
  return connectionRows(userId).map(publicConnection);
}

export function connectionName(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > connectionNameLimit) {
    throw new ProviderError(`Give the connection a name of 1–${connectionNameLimit} characters.`);
  }
  return value.trim();
}

function secretContext({ userId, id, kind }: ConnectionIdentity) {
  return JSON.stringify(["kotoba", "provider", userId, id, kind]);
}

export function readKey(row: ConnectionRow): string {
  if (!row.secret) throw new ProviderError("Reconnect this provider in Settings.", "auth");
  const saved = unseal<{ type: string; key?: string }>(row.secret, secretContext(row));
  if (saved?.type !== "key" || typeof saved.key !== "string") {
    throw new ProviderError("Reconnect this provider in Settings.", "auth");
  }
  return saved.key;
}

export function encryptKey(row: ConnectionIdentity, key: string) {
  return seal({ type: "key", key }, secretContext(row));
}

export function readPlan(row: ConnectionRow): PlanSecret {
  if (row.kind !== "chatgpt" || !row.secret) throw new ProviderError("Reconnect your ChatGPT plan.", "auth");
  const plan = unseal<PlanSecret>(row.secret, secretContext(row));
  if (plan?.type !== "plan" || typeof plan.clientId !== "string" || typeof plan.subject !== "string") {
    throw new ProviderError("Reconnect your ChatGPT plan.", "auth");
  }
  return plan;
}

export function encryptPlan(row: ConnectionIdentity, plan: PlanSecret) {
  return seal(plan, secretContext(row));
}

export function insertConnection(
  userId: string,
  kind: ProviderKind,
  name: string,
  model: string,
  choices: ModelChoice[],
  credential: string | PlanSecret,
  status: ConnectionStatus = "ready",
) {
  const id = randomUUID();
  const identity = { id, userId, kind };
  const secret = typeof credential === "string" ? encryptKey(identity, credential) : encryptPlan(identity, credential);
  const position = db.select({ value: sql<number>`coalesce(max(${providerConnections.position}), -1) + 1` })
    .from(providerConnections).where(eq(providerConnections.userId, userId));
  const row = db.insert(providerConnections).values({
    ...identity, name, model, models: JSON.stringify(choices), secret, position: sql`(${position})`,
    status, enabled: status === "ready",
  }).returning().get();
  return publicConnection(row);
}

export function reorderConnections(userId: string, ids: string[]) {
  db.transaction((tx) => {
    const current = connectionRows(userId);
    const unique = new Set(ids);
    if (ids.length !== unique.size || current.length !== unique.size || current.some((c) => !unique.has(c.id))) {
      throw new ProviderError("The connection list changed. Refresh and reorder it again.");
    }
    ids.forEach((id, position) => {
      tx.update(providerConnections).set({ position }).where(connectionFilter(userId, id)).run();
    });
  }, { behavior: "immediate" });
}
