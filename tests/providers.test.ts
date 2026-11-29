import assert from "node:assert/strict";
import { before, beforeEach, test, type TestContext } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { gradingSchema, validateGrade } from "../src/content";
import { digest, seal, unseal } from "../src/providers/crypto";

let api: typeof import("../src/providers");
let db: typeof import("../src/server/db").sqlite;
let oauth: typeof import("../src/providers/oauth");
let store: typeof import("../src/providers/store");
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
const owner = { user: { id: "one" }, sessionHash: "session-one" };
const other = { user: { id: "two" }, sessionHash: "session-two" };
const original = "毎日、日本語を学んでいます。";
const grade = {
  task: "grade" as const,
  system: "Tutor instructions",
  input: original,
  schema: gradingSchema,
  validate: (v: unknown) => validateGrade(v, original),
};
const good = { verdict: "correct", feedback: [] };
const testApi = "test-key-for-transport";
const planClient = "oaiapp_test_fixture";
const scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";

before(async () => {
  process.env.KOTOBA_DB = ":memory:";
  process.env.KOTOBA_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  const database = await import("../src/server/db");
  db = database.sqlite;
  database.migrate();
  api = await import("../src/providers");
  store = await import("../src/providers/store");
  oauth = await import("../src/providers/oauth");
  keys = await generateKeyPair("RS256");
});

beforeEach(() => {
  db.exec("DELETE FROM oauth_states; DELETE FROM users");
  for (const user of ["one", "two"]) {
    db.prepare("INSERT INTO users(id,username,password_hash) VALUES(?,?,?)").run(
      user,
      user,
      "unused-fixture",
    );
  }
  process.env.APP_ORIGIN = "http://127.0.0.1:3000";
  process.env.OPENAI_PLAN_LOCAL = "true";
  process.env.OPENAI_PLAN_HOST_ID = "urn:uuid:" + randomUUID();
});

const openAIModel = "gpt-6.2-sol";
const anthropicModel = "claude-sonnet-4-6";
const issuer = "https://auth.openai.com";
function json(value: unknown, status = 200) {
  return Response.json(value, { status });
}
function openAIOutput(text: string) {
  return json({
    id: "resp_fixture",
    created_at: 1700000000,
    model: openAIModel,
    status: "completed",
    output: [
      {
        type: "message",
        role: "assistant",
        id: "msg_fixture",
        status: "completed",
        content: [{ type: "output_text", text, annotations: [] }],
      },
    ],
    usage: { input_tokens: 10, output_tokens: 6, total_tokens: 16 },
  });
}
function sse(events: object[]) {
  return new Response(events.map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}
function planOutput(value: unknown) {
  return sse([{ type: "response.output_text.delta", delta: JSON.stringify(value) }, {
    type: "response.completed",
    response: { status: "completed" },
  }]);
}
type Call = { url: string; headers: Headers; body: string };
type FetchReply = (call: Call) => Response | undefined | Promise<Response | undefined>;
function fakeProvider(t: TestContext, reply?: FetchReply) {
  const calls: Call[] = [];
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, options?: RequestInit) => {
    const call: Call = {
      url: input instanceof Request ? input.url : String(input),
      headers: new Headers(options?.headers),
      body: String(options?.body || ""),
    };
    calls.push(call);
    const special = await reply?.(call);
    if (special) return special;
    const { url, headers, body } = call;
    if (url.endsWith("/.well-known/openid-configuration")) {
      return json({
        issuer,
        authorization_endpoint: issuer + "/authorize",
        token_endpoint: issuer + "/token",
        jwks_uri: issuer + "/jwks",
        revocation_endpoint: issuer + "/revoke",
      });
    }
    if (url.endsWith("/jwks")) {
      return json({ keys: [{ ...await exportJWK(keys.publicKey), kid: "kotoba-test", alg: "RS256" }] });
    }
    if (url.endsWith("/revoke")) return new Response(null, { status: 200 });
    if (url.startsWith("https://api.anthropic.com/v1/models")) {
      return json({
        data: [{
          id: anthropicModel,
          display_name: "Claude Sonnet",
          capabilities: { structured_outputs: { supported: true } },
        }],
        has_more: false,
      });
    }
    if (url === "https://api.openai.com/v1/models") {
      return headers.get("authorization")?.startsWith("Bearer test-plan")
        ? json({
          models: [{ slug: openAIModel, display_name: "Plan model", visibility: "list" }, {
            slug: "hidden",
            visibility: "hide",
          }],
        })
        : json({ data: [{ id: openAIModel }, { id: "gpt-4.1-mini" }, { id: "gpt-image-2" }] });
    }
    const value = body.includes("Verify this connection.") ? { ready: true } : good;
    if (url === "https://api.anthropic.com/v1/messages") {
      const format = JSON.parse(body);
      const tool = format.tools?.find((t: { name: string }) => t.name === "json");
      return json({
        id: "msg_fixture",
        type: "message",
        model: anthropicModel,
        role: "assistant",
        content: tool
          ? [{ type: "tool_use", id: "tool_fixture", name: "json", input: value }]
          : [{ type: "text", text: JSON.stringify(value) }],
        stop_reason: tool ? "tool_use" : "end_turn",
        usage: { input_tokens: 10, output_tokens: 6 },
      });
    }
    if (url === "https://api.openai.com/v1/responses") {
      return JSON.parse(body).stream ? planOutput(value) : openAIOutput(JSON.stringify(value));
    }
    throw new Error("Unmatched fixture transport.");
  });
  return calls;
}

test("the new API-key providers list model choices and grade through their SDK transports", async (t) => {
  const gemini = "gemini-3.5-flash";
  const deepseek = "deepseek-flash";
  const grok = "grok-4.7";
  const router = "mistralai/mistral-small";
  const calls = fakeProvider(t, async ({ url, headers, body }) => {
    const value = body.includes("Verify this connection.") ? { ready: true } : good;
    const text = JSON.stringify(value);
    if (url.startsWith("https://generativelanguage.googleapis.com/v1beta/models")) {
      assert.equal(headers.get("x-goog-api-key"), testApi);
      assert.equal(headers.get("authorization"), null);
      if (url.endsWith(":generateContent")) {
        assert.equal(JSON.parse(body).generationConfig.responseMimeType, "application/json");
        return json({ candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }] });
      }
      return url.includes("pageToken=next")
        ? json({ models: [{ name: "models/" + gemini, supportedGenerationMethods: ["generateContent"] }] })
        : json({
          models: [{ name: "models/gemini-embedding", supportedGenerationMethods: ["embedContent"] }],
          nextPageToken: "next",
        });
    }
    assert.equal(headers.get("authorization"), "Bearer " + testApi);
    if (url === "https://api.deepseek.com/models") return json({ data: [{ id: deepseek }] });
    if (url === "https://api.x.ai/v1/language-models") return json({ models: [{ id: grok }] });
    if (url === "https://openrouter.ai/api/v1/models/user") {
      return json({ data: [{
        id: router, name: "Mistral Small", supported_parameters: ["structured_outputs"],
        architecture: { input_modalities: ["text"], output_modalities: ["text"] },
      }] });
    }
    const params = JSON.parse(body);
    if (url === "https://api.x.ai/v1/responses") {
      assert.equal(params.store, false);
      assert.equal(params.text.format.type, "json_schema");
      return json({ ...await openAIOutput(text).json(), model: grok, object: "response" });
    }
    if (url === "https://api.deepseek.com/chat/completions" || url === "https://openrouter.ai/api/v1/chat/completions") {
      assert.equal(params.response_format.type, params.model === deepseek ? "json_object" : "json_schema");
      return json({
        id: "chat_fixture", object: "chat.completion", created: 1700000000, model: params.model,
        choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 6, total_tokens: 16 },
      });
    }
  });
  for (const [kind, model] of [["google", gemini], ["deepseek", deepseek], ["xai", grok], ["openrouter", router]] as const) {
    const connection = await api.addKey("one", { kind, name: kind, key: testApi });
    assert.deepEqual(connection.models, [model]);
    assert.deepEqual(await api.requestExternal("one", { ...grade, connectionId: connection.id }), { value: good });
  }
  assert.equal(calls.length, 13);
});

test("both key adapters enumerate actual catalogs, verify inference, encrypt at rest and scope every read/write/call", async (t) => {
  const calls = fakeProvider(t);
  const a = await api.addKey("one", {
    kind: "openai",
    key: testApi,
    name: "OpenAI project",
    model: openAIModel,
  });
  const b = await api.addKey("one", { kind: "anthropic", key: "test-claude-fixture", name: "Claude" });
  assert.deepEqual(a.models, [openAIModel, "gpt-4.1-mini"]);
  assert.equal(b.model, anthropicModel);
  assert.equal(calls.filter((c) => /responses|messages/.test(c.url)).length, 2);
  const raw = store.connectionRow("one", a.id);
  assert.ok(!raw.secret.includes(testApi));
  assert.ok(!JSON.stringify(api.listConnections("one")).includes(testApi));
  assert.deepEqual(api.listConnections("two"), []);
  assert.equal(a.maskedSecret, "••••••••");
  const count = calls.length;
  await assert.rejects(api.requestExternal("two", { ...grade, connectionId: a.id }), /not found/);
  await assert.rejects(api.updateConnection("two", a.id, { enabled: false }), /not found/);
  await assert.rejects(api.removeConnection("two", a.id), /not found/);
  assert.throws(() => api.reorderConnections("two", [a.id]), /changed/);
  assert.equal(count, calls.length);
  for (const conn of [a, b]) {
    assert.deepEqual((await api.requestExternal("one", { ...grade, connectionId: conn.id })).value, good);
  }
  const oa = JSON.parse(calls.find((c) => c.url.endsWith("responses") && c.body.includes(original))!.body);
  assert.equal(oa.store, false);
  assert.equal(oa.text.format.type, "json_schema");
  assert.deepEqual(oa.prompt_cache_options, { mode: "explicit" });
  assert.equal(oa.input[0].content[0].prompt_cache_breakpoint.mode, "explicit");
  const claude = JSON.parse(calls.find((c) => c.url.endsWith("messages") && c.body.includes(original))!.body);
  assert.equal(claude.system[0].cache_control.type, "ephemeral");
  const ciphertext = seal({ key: testApi }, "one");
  assert.equal(unseal<{ key: string }>(ciphertext, "one").key, testApi);
  assert.throws(() => unseal(ciphertext, "two"), /opened/);
});

test("selected plan tries first; a terminal usage error switches once to the next enabled metered key", async (t) => {
  const used: string[] = [];
  fakeProvider(t, ({ url, body, headers }) => {
    if (!url.endsWith("responses") || !body.includes(original)) return;
    used.push(headers.get("authorization")!);
    if (JSON.parse(body).stream) {
      return sse([{ type: "response.output_text.delta", delta: JSON.stringify(good) }, {
        type: "response.failed",
        response: { error: { code: "subscription_sharing_usage_limit_exceeded" } },
      }]);
    }
  });
  const first = await api.addKey("one", { kind: "openai", key: testApi, name: "Metered" });
  const disabled = await api.addKey("one", { kind: "openai", key: testApi + "2", name: "Excluded" });
  await api.updateConnection("one", disabled.id, { enabled: false });
  const sub = store.insertConnection("one", "chatgpt", "Plan", openAIModel, [{
    id: openAIModel,
    label: "Model",
    format: "native",
  }], {
    type: "plan",
    clientId: planClient,
    subject: "fixture",
    accessToken: "test-plan-token",
    refreshToken: "test-plan-renew",
    scope,
    expiresAt: Date.now() + 3600_000,
  });
  api.reorderConnections("one", [disabled.id, first.id, sub.id]);
  const result = await api.requestExternal("one", { ...grade, connectionId: sub.id });
  assert.deepEqual(used, ["Bearer test-plan-token", "Bearer " + testApi]);
  assert.deepEqual(result, { value: good, switchedTo: "Metered" });
});

test("a malformed reply and an invalid quote exhaust bounded repair, then recover after replacing a credential", async (t) => {
  let invalid = 0;
  fakeProvider(t, ({ url, headers, body }) => {
    if (
      url.endsWith("responses") && body.includes(original) &&
      headers.get("authorization") === "Bearer " + testApi
    ) {
      invalid++;
      return openAIOutput(
        invalid === 1 ? "invalid JSON" : JSON.stringify({
          verdict: "retry",
          feedback: [{
            type: "correction",
            quote: "missing",
            occurrence: 1,
            replacement: "水",
            explanation: "Use 水.",
          }],
        }),
      );
    }
  });
  const a = await api.addKey("one", { kind: "openai", key: testApi, name: "Practice" });
  await assert.rejects(api.requestExternal("one", { ...grade, connectionId: a.id }), /No enabled connection/);
  assert.equal(invalid, 2);
  await api.updateConnection("one", a.id, { key: "test-restored-key" });
  assert.deepEqual((await api.requestExternal("one", { ...grade, connectionId: a.id })).value, good);
  await api.disconnectConnection("one", a.id);
  assert.equal(api.listConnections("one")[0].status, "disconnected");
  await api.updateConnection("one", a.id, { key: "test-restored-key" });
  assert.equal(api.listConnections("one")[0].enabled, true);
});

test("authorization state and PKCE are owner/session bound, single use, and denial makes no token request", async (t) => {
  const calls = fakeProvider(t);
  assert.equal(api.getPlanAvailability("127.0.0.1:3000").available, true);
  const alternate = api.getPlanAvailability("localhost:3000");
  assert.equal(alternate.available, false);
  assert.equal(alternate.setupUrl, "http://127.0.0.1:3000/settings#connections");
  const url = await oauth.startPlan(owner, {});
  assert.equal(url.origin, issuer);
  assert.equal(url.searchParams.get("client_id"), "dynamic_agent_client");
  assert.equal(url.searchParams.get("ext_agent_host_id"), process.env.OPENAI_PLAN_HOST_ID);
  const expired = new URL(url.searchParams.get("redirect_uri")!);
  expired.search = new URLSearchParams({ state: url.searchParams.get("state")!, error: "access_denied" })
    .toString();
  await assert.rejects(oauth.finishPlan(other, expired), /expired/);
  await assert.rejects(oauth.finishPlan({ ...owner, sessionHash: "new-session" }, expired), /expired/);
  await assert.rejects(oauth.finishPlan(owner, expired), /declined/);
  await assert.rejects(oauth.finishPlan(owner, expired), /expired/);
  assert.ok(calls.every((c) => !c.url.endsWith("/token")));
  assert.deepEqual(api.listConnections("one"), []);
  process.env.APP_ORIGIN = "https://private.example";
  process.env.OPENAI_PLAN_LOCAL = "false";
  delete process.env.OPENAI_PLAN_APPROVED;
  assert.equal(api.getPlanAvailability().available, false);
  await assert.rejects(oauth.startPlan(owner, {}), /OpenAI approval/);
});

test("signed OIDC identity, provider-granted inference scopes, server model probe, rotating refresh and revocation", async (t) => {
  let authorize: URL;
  let granted = "openid";
  let renewals = 0;
  let revoke = false;
  let revoked = false;
  const calls = fakeProvider(t, async ({ url, body }) => {
    if (url.endsWith("/revoke")) {
      revoke = true;
      return new Response(null, { status: 200 });
    }
    if (!url.endsWith("/token")) return;
    const form = new URLSearchParams(body);
    assert.equal(form.get("client_id"), planClient);
    assert.equal(form.get("resource"), "https://api.openai.com/v1");
    if (form.get("grant_type") === "refresh_token") {
      await delay(20);
      renewals++;
      if (revoked) return json({ error: "invalid_grant" }, 400);
      return json({
        token_type: "Bearer",
        access_token: "test-plan-new",
        refresh_token: "test-rotating-new",
        expires_in: 3600,
      });
    }
    assert.equal(form.get("redirect_uri"), authorize.searchParams.get("redirect_uri"));
    assert.equal(digest(form.get("code_verifier")!), authorize.searchParams.get("code_challenge"));
    const jwt = await new SignJWT({ nonce: authorize.searchParams.get("nonce") }).setProtectedHeader({
      alg: "RS256",
      kid: "kotoba-test",
    })
      .setIssuedAt().setExpirationTime("1h").setIssuer(issuer).setAudience(planClient).setSubject(
        "subject-fixture",
      ).sign(keys.privateKey);
    return json({
      id_token: jwt,
      access_token: "test-plan-access",
      refresh_token: "test-plan-refresh",
      token_type: "Bearer",
      scope: granted,
      expires_in: 3600,
    });
  });
  const callback = () => {
    const u = new URL(authorize.searchParams.get("redirect_uri")!);
    u.search = new URLSearchParams({
      code: "code-fixture",
      state: authorize.searchParams.get("state")!,
      client_id: planClient,
      scope,
    }).toString();
    return u;
  };
  authorize = await oauth.startPlan(owner, {});
  await assert.rejects(oauth.finishPlan(owner, callback()), /not granted/);
  const pending = api.listConnections("one")[0];
  assert.equal(pending.status, "reconnect");
  assert.equal(pending.enabled, false);
  assert.ok(!calls.some((c) => c.url.endsWith("/responses")));
  granted = scope;
  authorize = await oauth.startPlan(owner, { connectionId: pending.id });
  assert.equal(authorize.searchParams.get("client_id"), planClient);
  await oauth.finishPlan(owner, callback());
  assert.equal(api.listConnections("one")[0].status, "ready");
  assert.deepEqual(api.listConnections("one")[0].models, [openAIModel]);
  const modelCall = JSON.parse(calls.find((c) => c.url.endsWith("/responses"))!.body);
  assert.equal(modelCall.store, false);
  assert.equal(modelCall.stream, true);
  assert.equal(modelCall.max_output_tokens, undefined);
  const row = store.connectionRow("one", pending.id);
  assert.deepEqual(
    await Promise.all([
      oauth.accessFor(row, AbortSignal.timeout(3000), "test-plan-access"),
      oauth.accessFor(row, AbortSignal.timeout(3000), "test-plan-access"),
    ]),
    ["test-plan-new", "test-plan-new"],
  );
  assert.equal(renewals, 1);
  const fresh = store.connectionRow("one", row.id);
  const tokens = store.readCredential(fresh);
  assert.equal(tokens.type === "plan" && tokens.refreshToken, "test-rotating-new");
  assert.ok(!fresh.secret.includes("test-rotating-new"));
  revoked = true;
  await assert.rejects(oauth.accessFor(fresh, AbortSignal.timeout(3000), "test-plan-new"), /revoked/);
  assert.equal(api.listConnections("one")[0].status, "reconnect");
  authorize = await oauth.startPlan(owner, { connectionId: pending.id });
  await oauth.finishPlan(owner, callback());
  revoke = false;
  assert.deepEqual(await api.disconnectConnection("one", row.id), { revocationConfirmed: true });
  assert.equal(revoke, true);
  assert.equal(api.listConnections("one")[0].status, "disconnected");
  assert.deepEqual(store.readCredential(store.connectionRow("one", row.id)), {
    type: "plan",
    clientId: planClient,
    subject: "subject-fixture",
  });
});

test("hosted confidential flow uses the registered URL, the provisioned auth method and verified nonce", async (t) => {
  process.env.APP_ORIGIN = "https://private.example";
  process.env.OPENAI_PLAN_LOCAL = "false";
  process.env.OPENAI_PLAN_APPROVED = "true";
  process.env.OPENAI_PLAN_CLIENT_ID = planClient;
  const clientSecret = "private-test-registration";
  process.env.OPENAI_PLAN_CLIENT_SECRET = clientSecret;
  let authorize: URL;
  let badNonce = true;
  const calls = fakeProvider(t, async ({ url, headers, body }) => {
    if (!url.endsWith("/token")) return;
    const form = new URLSearchParams(body);
    assert.equal(
      headers.get("authorization"),
      "Basic " + Buffer.from(planClient + ":" + clientSecret).toString("base64"),
    );
    assert.ok(!body.includes(clientSecret));
    assert.equal(form.get("redirect_uri"), "https://private.example/api/oauth/callback");
    const token = await new SignJWT({
      nonce: badNonce ? "other-browser" : authorize.searchParams.get("nonce"),
    })
      .setProtectedHeader({ alg: "RS256", kid: "kotoba-test" }).setIssuer(issuer).setAudience(planClient)
      .setSubject("subject-fixture")
      .setIssuedAt().setExpirationTime("1h").sign(keys.privateKey);
    return json({
      id_token: token,
      access_token: "test-plan-access",
      refresh_token: "test-plan-refresh",
      token_type: "Bearer",
      scope,
      expires_in: 3600,
    });
  });
  const start = async () => {
    authorize = await oauth.startPlan(owner, { name: "Hosted plan" });
    assert.equal(authorize.searchParams.get("client_id"), planClient);
    assert.equal(authorize.searchParams.has("ext_agent_host_id"), false);
    const callback = new URL(authorize.searchParams.get("redirect_uri")!);
    callback.search = new URLSearchParams({
      state: authorize.searchParams.get("state")!,
      code: "hosted-test-code",
    }).toString();
    return oauth.finishPlan(owner, callback);
  };
  await assert.rejects(start(), /identity verification/);
  assert.ok(calls.every((c) => !c.url.endsWith("responses")));
  assert.deepEqual(api.listConnections("one"), []);
  badNonce = false;
  await start();
  assert.equal(api.listConnections("one")[0].name, "Hosted plan");
  delete process.env.OPENAI_PLAN_CLIENT_SECRET;
});

test("deck generation uses the selected model, repairs schema capability and validates separately from grading", async (t) => {
  const calls = fakeProvider(t, ({ url, body }) => {
    if (!url.endsWith("responses") || !body.includes("Travel deck")) return;
    const request = JSON.parse(body);
    if (request.text?.format?.type === "json_schema") {
      return json({
        error: {
          code: "unsupported_parameter",
          message: "Unsupported response_format",
          param: "text.format",
          type: "invalid_request_error",
        },
      }, 400);
    }
    return openAIOutput(JSON.stringify({ title: "Travel" }));
  });
  const conn = await api.addKey("one", { kind: "openai", name: "Keys", key: testApi, model: openAIModel });
  const task = {
    task: "generate" as const,
    connectionId: conn.id,
    model: "gpt-4.1-mini",
    system: "Generate one deck.",
    input: "Travel deck",
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["title"],
      properties: { title: { type: "string" } },
    },
    validate: (v: unknown) => {
      assert.deepEqual(v, { title: "Travel" });
      return v;
    },
  };
  assert.deepEqual((await api.requestExternal("one", task)).value, { title: "Travel" });
  const attempts = calls.filter((c) => c.body.includes("Travel deck"));
  assert.equal(attempts.length, 2);
  const retry = JSON.parse(attempts[1].body);
  assert.equal(retry.model, "gpt-4.1-mini");
  assert.ok(JSON.stringify(retry.input).includes("Return only a JSON object with this schema."));
  assert.equal(api.listConnections("one")[0].model, openAIModel);
  assert.equal(
    api.listConnections("one")[0].modelChoices.find((m) => m.id === "gpt-4.1-mini")?.format,
    "text",
  );
});
