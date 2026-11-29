import { randomUUID } from "node:crypto";
import { sqlite } from "@/src/server/db";
import { seal, unseal } from "./crypto";
import {
  type ConnectionStatus,
  type Credential,
  type ModelChoice,
  ProviderError,
  type ProviderKind,
  type PublicConnection,
} from "./types";

export type ConnectionRow = {
  id: string;
  user_id: string;
  kind: ProviderKind;
  name: string;
  model: string;
  models: string;
  enabled: number;
  position: number;
  secret: string;
  status: ConnectionStatus;
};

export function connectionRow(userId: string, id: string): ConnectionRow {
  const row = sqlite.prepare("SELECT * FROM provider_connections WHERE user_id=? AND id=?").get(userId, id);
  if (!row) throw new ProviderError("Connection not found.");
  return row as ConnectionRow;
}

export function connectionRows(userId: string) {
  return sqlite.prepare("SELECT * FROM provider_connections WHERE user_id=? ORDER BY position, id").all(
    userId,
  ) as ConnectionRow[];
}

export function catalog(row: ConnectionRow): ModelChoice[] {
  return JSON.parse(row.models);
}

export function publicConnection(row: ConnectionRow): PublicConnection {
  const choices = catalog(row);
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    model: row.model,
    models: choices.map((m) => m.id),
    modelChoices: choices,
    enabled: Boolean(row.enabled),
    status: row.status,
    position: row.position,
    maskedSecret: row.status === "ready" ? "••••••••" : "",
  };
}

export function listConnections(userId: string): PublicConnection[] {
  return connectionRows(userId).map(publicConnection);
}

export function connectionName(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 64) {
    throw new ProviderError("Give the connection a name of 1–64 characters.");
  }
  return value.trim();
}

function secretContext(userId: string, id: string, kind: ProviderKind) {
  return JSON.stringify(["kotoba", "provider", userId, id, kind]);
}

export function readCredential(row: ConnectionRow): Credential {
  if (!row.secret) throw new ProviderError("Reconnect this provider in Settings.", "auth");
  return unseal(row.secret, secretContext(row.user_id, row.id, row.kind));
}

export function encryptCredential(
  row: Pick<ConnectionRow, "user_id" | "id" | "kind">,
  credential: Credential,
) {
  return seal(credential, secretContext(row.user_id, row.id, row.kind));
}

export function insertConnection(
  userId: string,
  kind: ProviderKind,
  name: string,
  model: string,
  choices: ModelChoice[],
  credential: Credential,
  status: ConnectionStatus = "ready",
) {
  const id = randomUUID();
  const secret = encryptCredential({ user_id: userId, id, kind }, credential);
  sqlite.prepare(
    `INSERT INTO provider_connections (id,user_id,kind,name,model,models,secret,status,enabled,position)
    SELECT ?,?,?,?,?,?,?,?,?,COALESCE(MAX(position),-1)+1 FROM provider_connections WHERE user_id=?`,
  )
    .run(
      id,
      userId,
      kind,
      connectionName(name),
      model,
      JSON.stringify(choices),
      secret,
      status,
      Number(status === "ready"),
      userId,
    );
  return publicConnection(connectionRow(userId, id));
}

export function reorderConnections(userId: string, ids: string[]) {
  return sqlite.transaction(() => {
    const current = connectionRows(userId);
    const unique = new Set(ids);
    if (
      !Array.isArray(ids) || ids.length !== unique.size || current.length !== unique.size ||
      current.some((c) => !unique.has(c.id))
    ) {
      throw new ProviderError("The connection list changed. Refresh and reorder it again.");
    }
    const update = sqlite.prepare("UPDATE provider_connections SET position=? WHERE user_id=? AND id=?");
    ids.forEach((id, position) => update.run(position, userId, id));
    return listConnections(userId);
  }).immediate();
}
