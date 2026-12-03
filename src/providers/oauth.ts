import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { changePreferences } from "@/src/server/accounts";
import { sqlite } from "@/src/server/db";
import { digest, seal, unseal } from "./crypto";
import { planBrowserOrigin, planConfig } from "./plan-config";
import {
  connectionName,
  type ConnectionRow,
  connectionRow,
  encryptPlan,
  insertConnection,
  readPlan,
} from "./store";
import { enumerateModels, selectModel, verifyInference } from "./transport";
import { type ConnectionStatus, type ModelChoice, type PlanSecret, ProviderError } from "./types";

const issuer = "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
const planScope = "chatgpt.tokens.use.direct";
const requestedScopes = "openid profile email offline_access resource.invoke " + planScope;
function issuedClient(value: string) {
  return value !== "dynamic_agent_client" && /^[A-Za-z0-9][A-Za-z0-9._:~-]{0,254}$/.test(value);
}
const sessionTTL = 10 * 60_000;
type Account = { user: { id: string }; sessionHash: string };

const trustedEndpoint = z.url().refine((url) => new URL(url).origin === issuer);
const discoverySchema = z.object({
  issuer: z.literal(issuer),
  authorization_endpoint: trustedEndpoint,
  token_endpoint: trustedEndpoint,
  jwks_uri: trustedEndpoint,
  revocation_endpoint: trustedEndpoint,
});
type Discovery = z.infer<typeof discoverySchema>;
let known: { until: number; value: Discovery } | undefined;
async function discover(): Promise<Discovery> {
  if (known && known.until > Date.now()) return known.value;
  try {
    const res = await fetch(issuer + "/.well-known/openid-configuration", {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw new Error();
    const value = discoverySchema.parse(await res.json());
    known = { value, until: Date.now() + 3600_000 };
    return value;
  } catch {
    throw new ProviderError("OpenAI authorization metadata is unavailable. Try again.", "unavailable");
  }
}

type Pending = {
  verifier: string;
  nonce: string;
  redirectUri: string;
  returnOrigin: string;
  clientId: string;
  name: string;
  connectionId?: string;
  credentialVersion?: string;
  response?: { denied: boolean; code: string | null; clientId: string | null };
};
function stateContext(owner: string, stateHash: string) {
  return JSON.stringify(["kotoba", "oauth", owner, stateHash]);
}

export async function startPlan(account: Account, options: { returnOrigin: string; connectionId?: string }) {
  const cfg = planConfig();
  if (planBrowserOrigin(new URL(options.returnOrigin).host) !== options.returnOrigin) {
    throw new ProviderError("Start ChatGPT sign-in from local Kotoba.");
  }
  const row = options.connectionId ? connectionRow(account.user.id, options.connectionId) : undefined;
  if (row && row.kind !== "chatgpt") throw new ProviderError("Select a ChatGPT connection.");
  const existing = row?.secret ? readPlan(row) : undefined;
  const metadata = await discover();
  const state = randomBytes(32).toString("base64url");
  const stateHash = digest(state);
  const pending: Pending = {
    verifier: randomBytes(48).toString("base64url"),
    nonce: randomBytes(32).toString("base64url"),
    redirectUri: cfg.redirectUri,
    returnOrigin: options.returnOrigin,
    clientId: existing?.clientId ?? "dynamic_agent_client",
    name: connectionName(row?.name ?? "ChatGPT plan"),
    ...(row && { connectionId: row.id, credentialVersion: digest(row.secret) }),
  };
  const encrypted = seal(pending, stateContext(account.user.id, stateHash));
  sqlite.transaction(() => {
    sqlite.prepare("DELETE FROM oauth_states WHERE expires<=?").run(Date.now());
    sqlite.prepare("INSERT INTO oauth_states (state,user_id,session_hash,payload,expires) VALUES (?,?,?,?,?)")
      .run(stateHash, account.user.id, account.sessionHash, encrypted, Date.now() + sessionTTL);
  })();
  const url = new URL(metadata.authorization_endpoint);
  url.search = new URLSearchParams({
    client_id: pending.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: "code",
    resource,
    scope: requestedScopes,
    state,
    nonce: pending.nonce,
    code_challenge: digest(pending.verifier),
    code_challenge_method: "S256",
    ext_agent_host_id: cfg.hostId,
    ...(pending.clientId === "dynamic_agent_client" && { agent_name_hint: "kotoba" }),
  }).toString();
  return url;
}

function stateFrom(url: URL) {
  const state = url.searchParams.get("state");
  if (!state || !/^[\w-]{43}$/.test(state)) throw expiredState();
  return state;
}

function expiredState() {
  return new ProviderError("This authorization attempt has expired. Start again.", "expired");
}

export function receivePlanCallback(url: URL) {
  const cfg = planConfig();
  if (url.origin + url.pathname !== cfg.redirectUri) throw expiredState();
  const raw = stateFrom(url);
  const state = digest(raw);
  return sqlite.transaction(() => {
    const row = sqlite.prepare("SELECT user_id, payload FROM oauth_states WHERE state=? AND expires>?")
      .get(state, Date.now()) as { user_id: string; payload: string } | undefined;
    if (!row) throw expiredState();
    const context = stateContext(row.user_id, state);
    const pending = unseal<Pending>(row.payload, context);
    if (pending.response || pending.redirectUri !== cfg.redirectUri || !pending.returnOrigin ||
        planBrowserOrigin(new URL(pending.returnOrigin).host) !== pending.returnOrigin) throw expiredState();
    const code = url.searchParams.get("code");
    const clientId = url.searchParams.get("client_id");
    const response = {
      denied: url.searchParams.has("error"),
      code: code && code.length <= 5000 ? code : null,
      clientId: clientId && issuedClient(clientId) ? clientId : null,
    };
    if (clientId && !response.clientId) response.denied = true;
    sqlite.prepare("UPDATE oauth_states SET payload=? WHERE state=?")
      .run(seal({ ...pending, response }, context), state);
    // The OpenAI callback always uses 127.0.0.1. Return to the hostname
    // that owns the signed-in Kotoba session without forwarding the OAuth code.
    const next = new URL("/auth/complete", pending.returnOrigin);
    next.searchParams.set("state", raw);
    return next;
  }).immediate();
}

function consumeState(account: Account, url: URL) {
  const state = digest(stateFrom(url));
  return sqlite.transaction(() => {
    const record = sqlite.prepare(
      "SELECT payload FROM oauth_states WHERE state=? AND user_id=? AND session_hash=? AND expires>?",
    ).get(state, account.user.id, account.sessionHash, Date.now()) as { payload: string } | undefined;
    if (!record) throw expiredState();
    const pending = unseal<Pending>(record.payload, stateContext(account.user.id, state));
    if (!pending.response || pending.returnOrigin !== url.origin ||
        pending.redirectUri !== planConfig().redirectUri) throw expiredState();
    sqlite.prepare("DELETE FROM oauth_states WHERE state=?").run(state);
    return { ...pending, response: pending.response };
  }).immediate();
}

const tokenHeaders = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };

const tokensSchema = z.object({
  id_token: z.string().min(1).optional(),
  access_token: z.string().min(1).optional(),
  refresh_token: z.string().min(1).optional(),
  token_type: z.string().optional(),
  scope: z.string().optional(),
  expires_in: z.number().int().positive().optional(),
});
type Tokens = z.infer<typeof tokensSchema>;
class RevokedGrant extends ProviderError {
  constructor() {
    super("This ChatGPT grant expired or was revoked. Reconnect in Settings.", "auth");
  }
}
async function exchange(
  clientId: string,
  params: Record<string, string>,
  signal: AbortSignal,
): Promise<Tokens> {
  const metadata = await discover();
  const res = await fetch(metadata.token_endpoint, {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    signal,
    headers: tokenHeaders,
    body: new URLSearchParams({ client_id: clientId, resource, ...params }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = typeof body.error === "string" ? body.error : body.error?.code;
    if (
      [
        "invalid_grant",
        "invalid_refresh_token",
        "token_expired",
        "refresh_token_expired",
        "refresh_token_invalidated",
        "refresh_token_reused",
      ].includes(code)
    ) {
      throw new RevokedGrant();
    }
    throw new ProviderError(
      "OpenAI could not exchange the authorization. Check registration or try again.",
      "unavailable",
    );
  }
  const parsed = tokensSchema.safeParse(body);
  if (!parsed.success) throw new ProviderError("OpenAI returned an incomplete authorization.", "unavailable");
  return parsed.data;
}

const jwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
async function verifiedSubject(idToken: string | undefined, clientId: string, nonce: string) {
  if (!idToken) throw new ProviderError("OpenAI identity verification failed.", "denied");
  const { jwks_uri } = await discover();
  let keys = jwks.get(jwks_uri);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(jwks_uri), { timeoutDuration: 5000 });
    jwks.set(jwks_uri, keys);
  }
  try {
    const { payload } = await jwtVerify(idToken, keys, {
      issuer,
      audience: clientId,
      algorithms: ["RS256"],
      requiredClaims: ["sub", "exp", "iat", "nonce"],
      clockTolerance: 5,
    });
    if (
      payload.nonce !== nonce || !payload.sub ||
      (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== clientId)
    ) throw new Error();
    return payload.sub;
  } catch {
    throw new ProviderError("OpenAI identity verification failed.", "denied");
  }
}

function authorizedTokens(base: PlanSecret, tokens: Tokens, renewing: boolean): PlanSecret {
  const scope = tokens.scope ?? (renewing ? base.scope : "");
  const scopes = new Set((scope || "").split(/\s+/));
  if (!scopes.has(planScope) || !scopes.has("resource.invoke")) {
    throw new ProviderError("Permission to use your ChatGPT plan was not granted.", "denied");
  }
  if (
    tokens.token_type?.toLowerCase() !== "bearer" || !tokens.access_token || !tokens.refresh_token ||
    !tokens.expires_in
  ) {
    throw new ProviderError(
      "OpenAI returned incomplete plan credentials. Reconnect to grant renewable access.",
      "denied",
    );
  }
  return {
    ...base,
    scope,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: Date.now() + tokens.expires_in * 1000,
  };
}

export function registration(secret: PlanSecret): PlanSecret {
  return { type: "plan", clientId: secret.clientId, subject: secret.subject };
}

function savePlan(
  user: string,
  pending: Pending,
  secret: PlanSecret,
  choices: ModelChoice[],
  model: string,
  status: ConnectionStatus,
) {
  if (!pending.connectionId) {
    return insertConnection(user, "chatgpt", pending.name, model, choices, secret, status).id;
  }
  const row = connectionRow(user, pending.connectionId);
  if (row.kind !== "chatgpt" || digest(row.secret) !== pending.credentialVersion) {
    throw new ProviderError("The connection changed. Start authorization again.", "expired");
  }
  const saved = sqlite.prepare(
    "UPDATE provider_connections SET secret=?,model=?,models=?,status=?,enabled=? WHERE id=? AND user_id=? AND secret=?",
  )
    .run(
      encryptPlan(row, secret),
      model,
      JSON.stringify(choices),
      status,
      Number(status === "ready"),
      row.id,
      user,
      row.secret,
    ).changes;
  if (!saved) throw new ProviderError("The connection changed. Start authorization again.", "expired");
  return row.id;
}

export async function finishPlan(account: Account, url: URL) {
  const p = consumeState(account, url);
  if (p.response.denied) throw new ProviderError("ChatGPT authorization was declined.", "denied");
  const { code, clientId: returned } = p.response;
  const clientId = p.clientId === "dynamic_agent_client" ? returned : p.clientId;
  if (
    !code || code.length > 5000 || !clientId || !issuedClient(clientId) || (returned && returned !== clientId)
  ) {
    throw new ProviderError("The ChatGPT authorization callback is incomplete.", "denied");
  }
  const signal = AbortSignal.timeout(40_000);
  const tokens = await exchange(clientId, {
    grant_type: "authorization_code",
    code,
    code_verifier: p.verifier,
    redirect_uri: p.redirectUri,
  }, signal);
  let subject: string;
  try {
    subject = await verifiedSubject(tokens.id_token, clientId, p.nonce);
  } catch (error) {
    if (tokens.refresh_token) await revokePlan({ type: "plan", clientId, subject: "", refreshToken: tokens.refresh_token });
    throw error;
  }
  const base: PlanSecret = { type: "plan", clientId, subject };
  let preferred: string | undefined;
  if (p.connectionId) {
    try {
      const row = connectionRow(account.user.id, p.connectionId);
      const existing = row.secret ? readPlan(row) : undefined;
      if (existing && (existing.subject !== subject || existing.clientId !== clientId)) {
        throw new ProviderError("The selected ChatGPT account differs from this connection.", "denied");
      }
      preferred = row.model;
    } catch (error) {
      if (tokens.refresh_token) await revokePlan({ ...base, refreshToken: tokens.refresh_token });
      throw error;
    }
  }
  let grant: PlanSecret;
  try {
    grant = authorizedTokens(base, tokens, false);
  } catch (error) {
    if (tokens.refresh_token) await revokePlan({ ...base, refreshToken: tokens.refresh_token });
    savePlan(account.user.id, p, base, [], "", "reconnect");
    throw error;
  }
  const access = grant.accessToken!;
  try {
    const choices = await enumerateModels("chatgpt", access, signal);
    const selected = selectModel(choices, choices.some((m) => m.id === preferred) ? preferred : undefined);
    const verified = await verifyInference(account.user.id, "chatgpt", access, selected, signal);
    sqlite.transaction(() => {
      const id = savePlan(
        account.user.id,
        p,
        grant,
        choices.map((m) => m.id === verified.id ? verified : m),
        verified.id,
        "ready",
      );
      changePreferences(account.user.id, { mode: "external", selectedConnection: id });
    }).immediate();
  } catch (error) {
    // End an unused renewable grant, including after removal in another tab.
    await revokePlan(grant);
    throw error;
  }
}

export async function revokePlan(secret: PlanSecret) {
  if (!secret.refreshToken) return true;
  for (let n = 0; n < 2; n++) {
    try {
      const metadata = await discover();
      const res = await fetch(metadata.revocation_endpoint, {
        method: "POST",
        headers: tokenHeaders,
        redirect: "error",
        body: new URLSearchParams({
          client_id: secret.clientId,
          token: secret.refreshToken,
          token_type_hint: "refresh_token",
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) return true;
      if (res.status < 500) break;
    } catch { /* retry once, then report that remote revocation is unconfirmed */ }
    if (!n) await delay(250);
  }
  return false;
}

export async function accessFor(
  row: ConnectionRow,
  signal: AbortSignal,
  rejectedToken?: string,
): Promise<string> {
  const lease = "refresh:" + row.id;
  const holder = randomUUID();
  while (!signal.aborted) {
    const fresh = connectionRow(row.userId, row.id);
    const saved = readPlan(fresh);
    if (!saved.refreshToken || !saved.accessToken || !saved.expiresAt) {
      throw new ProviderError("Reconnect your ChatGPT plan.", "auth");
    }
    if (saved.accessToken !== rejectedToken && saved.expiresAt > Date.now() + 60_000) {
      return saved.accessToken;
    }
    // SQLite lease serializes issuance of rotating tokens across Node workers. A
    // crashed worker releases it by expiry; all writes check the old ciphertext.
    const locked = sqlite.prepare(
      `INSERT INTO oauth_states (state,user_id,session_hash,payload,expires) VALUES (?,?,?,'',?)
      ON CONFLICT(state) DO UPDATE SET session_hash=excluded.session_hash,expires=excluded.expires WHERE oauth_states.expires<=?`,
    )
      .run(lease, fresh.userId, holder, Date.now() + 25_000, Date.now()).changes;
    if (!locked) {
      await delay(100, undefined, { signal });
      continue;
    }
    try {
      // Another worker may have finished refreshing after we read the row.
      if (connectionRow(row.userId, row.id).secret !== fresh.secret) continue;
      const tokens = await exchange(saved.clientId, {
        grant_type: "refresh_token",
        refresh_token: saved.refreshToken,
      }, AbortSignal.any([signal, AbortSignal.timeout(12_000)]));
      const renewed = authorizedTokens({ ...registration(saved), scope: saved.scope }, tokens, true);
      const changes =
        sqlite.prepare("UPDATE provider_connections SET secret=? WHERE id=? AND user_id=? AND secret=?")
          .run(encryptPlan(fresh, renewed), fresh.id, fresh.userId, fresh.secret).changes;
      if (changes) return renewed.accessToken!;
      await revokePlan(renewed);
      throw new ProviderError("The connection changed during refresh. Try again.", "auth");
    } catch (error) {
      if (error instanceof RevokedGrant || (error instanceof ProviderError && error.reason === "denied")) {
        sqlite.prepare(
          "UPDATE provider_connections SET secret=?,status='reconnect',enabled=0 WHERE id=? AND user_id=? AND secret=?",
        )
          .run(encryptPlan(fresh, registration(saved)), fresh.id, fresh.userId, fresh.secret);
      }
      throw error;
    } finally {
      sqlite.prepare("DELETE FROM oauth_states WHERE state=? AND user_id=? AND session_hash=?").run(
        lease,
        row.userId,
        holder,
      );
    }
  }
  throw new ProviderError("Provider authorization timed out. Try again.", "unavailable");
}
