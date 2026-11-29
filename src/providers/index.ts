import { sqlite } from "@/src/server/db";
import { ensureEncryption } from "./crypto";
import { accessFor, registration, revokePlan } from "./oauth";
import {
  catalog,
  connectionName,
  connectionRow,
  connectionRows,
  encryptCredential,
  insertConnection,
  publicConnection,
  readCredential,
} from "./store";
import { enumerateModels, selectModel, validatedInference, verifyInference } from "./transport";
import {
  apiKeyProviders,
  type ApiKeyProvider,
  type Credential,
  type ExternalRequest,
  type ModelChoice,
  ProviderError,
  type ProviderKind,
  safeProviderError,
} from "./types";

export { getPlanAvailability } from "./oauth";
export { listConnections, reorderConnections } from "./store";
export { type ExternalRequest, ProviderError, type ProviderKind, type PublicConnection } from "./types";

function newKey(value: unknown) {
  if (
    typeof value !== "string" || value.trim().length < 8 || value.length > 4096 || /\s/.test(value.trim())
  ) {
    throw new ProviderError("Enter a valid API key.");
  }
  return value.trim();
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
  options: { kind: ApiKeyProvider; name: string; key: string; model?: string },
) {
  if (!apiKeyProviders.includes(options.kind)) {
    throw new ProviderError("Choose a supported API provider.");
  }
  const name = connectionName(options.name);
  const key = newKey(options.key);
  ensureEncryption();
  const { choices, model } = await verifiedModels(userId, options.kind, key, options.model);
  return insertConnection(userId, options.kind, name, model, choices, { type: "key", key });
}

async function saveSettings(
  userId: string,
  id: string,
  patch: { name?: string; enabled?: boolean; model?: string; key?: string },
  refresh: boolean,
) {
  let row = connectionRow(userId, id);
  const name = patch.name === undefined ? row.name : connectionName(patch.name);
  if (patch.enabled !== undefined && typeof patch.enabled !== "boolean") {
    throw new ProviderError("Choose whether this connection is enabled.");
  }
  let model = patch.model ?? row.model;
  let choices = catalog(row);
  let encrypted = row.secret;
  let status = row.status;
  if (patch.key !== undefined) {
    if (row.kind === "chatgpt") throw new ProviderError("Use browser authorization for ChatGPT connections.");
    const key = newKey(patch.key);
    const result = await verifiedModels(userId, row.kind, key, model || undefined);
    ({ choices, model } = result);
    encrypted = encryptCredential(row, { type: "key", key });
    status = "ready";
  } else if (refresh || (patch.model !== undefined && patch.model !== row.model)) {
    const signal = AbortSignal.timeout(40_000);
    const key = await accessFor(row, signal);
    row = connectionRow(userId, id);
    encrypted = row.secret;
    if (refresh) {
      choices = await enumerateModels(row.kind, key, signal);
      if (!patch.model && !choices.some((m) => m.id === model)) model = selectModel(choices).id;
    }
    const choice = selectModel(choices, model);
    const tested = await verifyInference(userId, row.kind, key, choice, signal);
    choices = choices.map((m) => m.id === tested.id ? tested : m);
    status = "ready";
  }
  if (patch.enabled && status !== "ready") {
    throw new ProviderError("Reconnect and verify this provider before enabling it.");
  }
  const enabled = patch.enabled === undefined
    ? (status === "ready" && row.status !== "ready" ? 1 : row.enabled)
    : Number(patch.enabled);
  const changed =
    sqlite.prepare(`UPDATE provider_connections SET name=?,enabled=?,model=?,models=?,secret=?,status=?
    WHERE user_id=? AND id=? AND secret=? AND enabled=? AND model=? AND name=?`)
      .run(
        name,
        enabled,
        model,
        JSON.stringify(choices),
        encrypted,
        status,
        userId,
        id,
        row.secret,
        row.enabled,
        row.model,
        row.name,
      ).changes;
  if (!changed) throw new ProviderError("The connection changed in another tab. Refresh its settings.");
  return publicConnection(connectionRow(userId, id));
}

export function updateConnection(
  userId: string,
  id: string,
  patch: { name?: string; enabled?: boolean; model?: string; key?: string },
) {
  return saveSettings(userId, id, patch, false);
}
export function refreshModels(userId: string, id: string) {
  return saveSettings(userId, id, {}, true);
}

async function forget(userId: string, id: string, remove: boolean) {
  // Detach locally before contacting the provider, so fresh requests cannot use
  // a credential after the learner has disconnected it.
  const saved = sqlite.transaction((): Credential | undefined => {
    const row = connectionRow(userId, id);
    let saved: Credential | undefined;
    if (row.kind === "chatgpt" && row.secret) saved = readCredential(row);
    if (remove) sqlite.prepare("DELETE FROM provider_connections WHERE user_id=? AND id=?").run(userId, id);
    else {
      const keep = saved?.type === "plan" ? encryptCredential(row, registration(saved)) : "";
      sqlite.prepare(
        "UPDATE provider_connections SET enabled=0, status='disconnected', secret=? WHERE user_id=? AND id=?",
      ).run(keep, userId, id);
    }
    sqlite.prepare("UPDATE users SET selected_connection=NULL WHERE id=? AND selected_connection=?").run(
      userId,
      id,
    );
    return saved;
  }).immediate();
  return { revocationConfirmed: saved?.type === "plan" ? await revokePlan(saved) : true };
}

export function disconnectConnection(userId: string, id: string) {
  return forget(userId, id, false);
}
export function removeConnection(userId: string, id: string) {
  return forget(userId, id, true);
}

export async function requestExternal<T>(
  userId: string,
  request: ExternalRequest<T>,
): Promise<{ value: T; switchedTo?: string }> {
  const rows = connectionRows(userId);
  const primary = request.connectionId
    ? rows.find((c) => c.id === request.connectionId)
    : rows.find((c) => c.enabled && c.status === "ready");
  if (!primary) {
    throw new ProviderError(
      request.connectionId ? "Selected connection not found." : "Enable an AI connection in Settings.",
    );
  }
  const ordered = [primary, ...rows.filter((c) => c.id !== primary.id)].filter((c) =>
    c.enabled && c.status === "ready"
  );
  const budget = request.task === "grade" ? 95_000 : 150_000;
  const expires = Date.now() + budget;
  const deadline = AbortSignal.timeout(budget);
  let last: ProviderError | undefined;
  for (const [i, entry] of ordered.entries()) {
    request.signal?.throwIfAborted();
    if (deadline.aborted) break;
    const share = Math.max(1, Math.floor((expires - Date.now()) / (ordered.length - i)));
    const signal = AbortSignal.any([
      deadline,
      AbortSignal.timeout(Math.min(share, request.task === "grade" ? 32_000 : 55_000)),
      ...(request.signal ? [request.signal] : []),
    ]);
    try {
      const row = connectionRow(userId, entry.id);
      if (!row.enabled || row.status !== "ready") continue;
      const model = selectModel(
        catalog(row),
        entry.id === primary.id ? request.model || row.model : row.model,
      );
      let credential = await accessFor(row, signal);
      const run = async () => {
        const current = connectionRow(userId, row.id);
        if (!current.enabled || current.status !== "ready") {
          throw new ProviderError("The connection was disabled.", "unavailable");
        }
        const attempt = { owner: userId, kind: row.kind, credential, model, request, signal };
        return validatedInference(attempt, request.validate);
      };
      let result: { value: T; format: ModelChoice["format"] };
      try {
        result = await run();
      } catch (error) {
        if (safeProviderError(error).reason !== "auth") throw error;
        if (row.kind !== "chatgpt") {
          sqlite.prepare(
            "UPDATE provider_connections SET enabled=0,status='reconnect' WHERE user_id=? AND id=? AND secret=?",
          )
            .run(userId, row.id, row.secret);
          throw error;
        }
        credential = await accessFor(row, signal, credential);
        result = await run();
      }
      if (result.format !== model.format) {
        const updated = catalog(row).map((m) => m.id === model.id ? { ...m, format: result.format } : m);
        sqlite.prepare("UPDATE provider_connections SET models=? WHERE user_id=? AND id=? AND models=?")
          .run(JSON.stringify(updated), userId, row.id, row.models);
      }
      return { value: result.value, ...(row.id !== primary.id && { switchedTo: row.name }) };
    } catch (error) {
      request.signal?.throwIfAborted();
      last = safeProviderError(error);
    }
  }
  throw new ProviderError(
    (last ? last.message + " " : "") +
      "No enabled connection completed the request. Retry or choose another AI mode in Settings.",
    last?.reason || "unavailable",
  );
}
