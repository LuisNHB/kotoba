import { and, eq } from "drizzle-orm";
import { db } from "@/src/server/db";
import { providerConnections, users } from "@/src/server/schema";
import { ensureEncryption } from "./crypto";
import {
  catalog,
  connectionFilter,
  connectionName,
  connectionRow,
  connectionRows,
  encryptKey,
  insertConnection,
  readKey,
  retiredConnection,
} from "./store";
import { enumerateModels, selectModel, validatedInference, verifyInference } from "./transport";
import { apiKeyProviders, type ExternalRequest, ProviderError, type ProviderKind, safeProviderError } from "./types";

export { listConnections, reorderConnections } from "./store";

function newKey(value: string) {
  const key = value.trim();
  if (key.length < 8 || value.length > 4096 || /\s/.test(key)) {
    throw new ProviderError("Enter a valid API key.");
  }
  return key;
}

async function verifiedModels(owner: string, kind: ProviderKind, key: string, model?: string) {
  const signal = AbortSignal.timeout(40_000);
  const choices = await enumerateModels(kind, key, signal);
  const selected = selectModel(choices, model);
  const verified = await verifyInference(owner, kind, key, selected, signal);
  return { model: verified.id, choices: choices.map((m) => m.id === verified.id ? verified : m) };
}

export async function addKey(
  userId: string,
  options: { kind: ProviderKind; name: string; key: string; model?: string },
) {
  if (!apiKeyProviders.includes(options.kind)) throw new ProviderError("Choose a supported API provider.");
  const name = connectionName(options.name);
  const key = newKey(options.key);
  ensureEncryption();
  const { choices, model } = await verifiedModels(userId, options.kind, key, options.model);
  return insertConnection(userId, options.kind, name, model, choices, key);
}

type ConnectionPatch = { name?: string; enabled?: boolean; model?: string; key?: string };

async function saveSettings(userId: string, id: string, patch: ConnectionPatch, refresh: boolean) {
  const row = connectionRow(userId, id);
  const name = patch.name === undefined ? row.name : connectionName(patch.name);
  let model = patch.model ?? row.model;
  let choices = catalog(row);
  let secret = row.secret;
  let status = row.status;
  if (patch.key !== undefined) {
    const key = newKey(patch.key);
    ({ choices, model } = await verifiedModels(userId, row.kind, key, model || undefined));
    secret = encryptKey(row, key);
    status = "ready";
  } else if (refresh || (patch.model !== undefined && patch.model !== row.model)) {
    const signal = AbortSignal.timeout(40_000);
    const key = readKey(row);
    if (refresh) {
      choices = await enumerateModels(row.kind, key, signal);
      if (!patch.model && !choices.some((m) => m.id === model)) model = selectModel(choices).id;
    }
    const tested = await verifyInference(userId, row.kind, key, selectModel(choices, model), signal);
    choices = choices.map((m) => m.id === tested.id ? tested : m);
    status = "ready";
  }
  if (patch.enabled && status !== "ready") {
    throw new ProviderError("Reconnect and verify this provider before enabling it.");
  }
  const enabled = patch.enabled ?? (row.enabled || (status === "ready" && row.status !== "ready"));
  const changed = db.update(providerConnections)
    .set({ name, enabled, model, models: JSON.stringify(choices), secret, status })
    .where(and(
      connectionFilter(userId, id),
      eq(providerConnections.secret, row.secret),
      eq(providerConnections.enabled, row.enabled),
      eq(providerConnections.model, row.model),
      eq(providerConnections.name, row.name),
      eq(providerConnections.models, row.models),
    )).run().changes;
  if (!changed) throw new ProviderError("The connection changed in another tab. Refresh its settings.");
}

export function updateConnection(userId: string, id: string, patch: ConnectionPatch) {
  return saveSettings(userId, id, patch, false);
}

export function refreshModels(userId: string, id: string) {
  return saveSettings(userId, id, {}, true);
}

function forget(userId: string, id: string, remove: boolean) {
  db.transaction((tx) => {
    const filter = connectionFilter(userId, id);
    const { changes } = remove
      ? tx.delete(providerConnections).where(filter).run()
      : tx.update(providerConnections).set({ enabled: false, status: "disconnected", secret: "" }).where(filter).run();
    if (!changes) throw new ProviderError("Connection not found.");
    tx.update(users).set({ selectedConnection: null })
      .where(and(eq(users.id, userId), eq(users.selectedConnection, id))).run();
  }, { behavior: "immediate" });
}

export function disconnectConnection(userId: string, id: string) {
  forget(userId, id, false);
}

export function removeConnection(userId: string, id: string) {
  forget(userId, id, true);
}

export async function requestExternal<T>(
  userId: string,
  request: ExternalRequest<T>,
): Promise<{ value: T; switchedTo?: string }> {
  const rows = connectionRows(userId);
  let primary = rows.find((c) => c.id === request.connectionId);
  if (!primary && request.connectionId && !retiredConnection(userId, request.connectionId)) {
    throw new ProviderError("Selected connection not found.");
  }
  primary ??= rows.find((c) => c.enabled && c.status === "ready");
  if (!primary) throw new ProviderError("Enable an AI connection in Settings.");
  const primaryId = primary.id;
  const ordered = [primary, ...rows.filter((c) => c.id !== primaryId)].filter((c) =>
    c.enabled && c.status === "ready"
  );
  const interactive = request.task === "grade" || request.task === "conversation";
  const budget = interactive ? 95_000 : 150_000;
  const expires = Date.now() + budget;
  const deadline = AbortSignal.timeout(budget);
  let last: ProviderError | undefined;
  for (const [i, entry] of ordered.entries()) {
    request.signal?.throwIfAborted();
    if (deadline.aborted) break;
    const share = Math.max(1, Math.floor((expires - Date.now()) / (ordered.length - i)));
    const signal = AbortSignal.any([
      deadline,
      AbortSignal.timeout(Math.min(share, interactive ? 32_000 : 55_000)),
      ...(request.signal ? [request.signal] : []),
    ]);
    try {
      const row = connectionRow(userId, entry.id);
      if (!row.enabled || row.status !== "ready") continue;
      const model = selectModel(catalog(row), row.model);
      const credential = readKey(row);
      try {
        const { value, format } = await validatedInference(
          { owner: userId, kind: row.kind, credential, model, request, signal },
          request.validate,
        );
        if (format !== model.format) {
          const updated = catalog(row).map((m) => m.id === model.id ? { ...m, format } : m);
          db.update(providerConnections).set({ models: JSON.stringify(updated) })
            .where(and(connectionFilter(userId, row.id), eq(providerConnections.models, row.models))).run();
        }
        return { value, ...(row.id !== primaryId && { switchedTo: row.name }) };
      } catch (error) {
        if (safeProviderError(error).reason === "auth") {
          db.update(providerConnections).set({ enabled: false, status: "reconnect" })
            .where(and(connectionFilter(userId, row.id), eq(providerConnections.secret, row.secret))).run();
        }
        throw error;
      }
    } catch (error) {
      request.signal?.throwIfAborted();
      last = safeProviderError(error);
    }
  }
  throw new ProviderError(
    (last ? last.message + " " : "") +
      (request.task === "conversation"
        ? "No enabled connection completed the request. Retry or check your connections in Settings."
        : "No enabled connection completed the request. Retry or choose another AI mode in Settings."),
    last?.reason || "unavailable",
  );
}
