import assert from "node:assert/strict";
import { before, beforeEach, test, type TestContext } from "node:test";
import { randomBytes } from "node:crypto";
import { gradingSchema, validateGrade } from "../src/content";
import { seal, unseal } from "../src/providers/crypto";

let api: typeof import("../src/providers");
let db: typeof import("../src/server/db").sqlite;
let store: typeof import("../src/providers/store");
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

before(async () => {
  process.env.KOTOBA_DB = ":memory:";
  process.env.KOTOBA_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  const database = await import("../src/server/db");
  db = database.sqlite;
  api = await import("../src/providers");
  store = await import("../src/providers/store");
});

beforeEach(() => {
  db.exec("DELETE FROM users");
  for (const user of ["one", "two"]) {
    db.prepare("INSERT INTO users(id,username,password_hash) VALUES(?,?,?)").run(
      user,
      user,
      "unused-fixture",
    );
  }
});

const openAIModel = "gpt-6.2-sol";
const anthropicModel = "claude-sonnet-4-6";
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
    const { url, body } = call;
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
      return json({ data: [{ id: openAIModel }, { id: "gpt-4.1-mini" }, { id: "gpt-image-2" }] });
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
      return openAIOutput(JSON.stringify(value));
    }
    throw new Error("Unmatched fixture transport.");
  });
  return calls;
}

test("Gemini lists paginated text models and grades through its SDK transport", async (t) => {
  const gemini = "gemini-3.5-flash";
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
  });
  const connection = await api.addKey("one", { kind: "google", name: "Gemini", key: testApi });
  assert.deepEqual(connection.models.map((m) => m.id), [gemini]);
  assert.deepEqual(await api.requestExternal("one", { ...grade, connectionId: connection.id }), { value: good });
  assert.equal(calls.length, 4);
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
  assert.deepEqual(a.models.map((m) => m.id), [openAIModel, "gpt-4.1-mini"]);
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
  assert.throws(() => api.removeConnection("two", a.id), /not found/);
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

test("the selected API key tries first and falls back to the next enabled connection", async (t) => {
  const used: string[] = [];
  const selectedKey = "test-quota-limited";
  fakeProvider(t, ({ url, body, headers }) => {
    if (!url.endsWith("responses") || !body.includes(original)) return;
    const authorization = headers.get("authorization")!;
    used.push(authorization);
    if (authorization === "Bearer " + selectedKey) return json({ error: { message: "Limit reached" } }, 429);
  });
  const first = await api.addKey("one", { kind: "openai", key: testApi, name: "Fallback" });
  const disabled = await api.addKey("one", { kind: "openai", key: testApi + "2", name: "Excluded" });
  const selected = await api.addKey("one", { kind: "openai", key: selectedKey, name: "Primary" });
  await api.updateConnection("one", disabled.id, { enabled: false });
  api.reorderConnections("one", [disabled.id, first.id, selected.id]);
  const result = await api.requestExternal("one", { ...grade, connectionId: selected.id });
  assert.deepEqual(used, ["Bearer " + selectedKey, "Bearer " + testApi]);
  assert.deepEqual(result, { value: good, switchedTo: "Fallback" });
});

test("saved connections for retired providers are excluded and a retired grading preference uses a supported key", async (t) => {
  const calls = fakeProvider(t);
  const a = await api.addKey("one", { kind: "openai", key: testApi, name: "Existing key" });
  db.prepare(`INSERT INTO provider_connections (id,user_id,kind,name,model,models,position,secret)
    VALUES ('retired','one','chatgpt','Retired','old','[]',0,'legacy')`).run();
  assert.deepEqual(api.listConnections("one").map((c) => c.id), [a.id]);
  assert.deepEqual(await api.requestExternal("one", { ...grade, connectionId: "retired" }), { value: good });
  await assert.rejects(api.requestExternal("one", { ...grade, task: "generate", connectionId: "retired" }), /not found/);
  assert.throws(() => api.removeConnection("one", "retired"), /not found/);
  assert.equal(calls.length, 3);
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
    store.catalog(store.connectionRow("one", conn.id)).find((m) => m.id === "gpt-4.1-mini")?.format,
    "text",
  );
});
