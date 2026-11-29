// This fetch shim is loaded only by the disposable Playwright server.
const model = "gpt-fixture-mini";
const keys = ["Bearer fixture-primary-key", "Bearer fixture-metered-key"];
const request = globalThis.fetch.bind(globalThis);
const earlier = {
  verdict: "retry",
  feedback: [
    {
      type: "correction",
      quote: "に",
      occurrence: 1,
      replacement: "",
      explanation: "毎朝 gives the time by itself.",
    },
    {
      type: "correction",
      quote: "に",
      occurrence: 2,
      replacement: "を",
      explanation: "Use を to mark water as the thing you drink.",
    },
  ],
};
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin !== "https://api.openai.com") return request(input, init);
  const key = new Headers(init?.headers).get("authorization");
  if (!keys.includes(key))
    return Response.json({ error: { message: "Invalid fixture key." } }, { status: 401 });
  if (url.pathname === "/v1/models") return Response.json({ data: [{ id: model }] });
  if (url.pathname !== "/v1/responses") return new Response(null, { status: 404 });
  const body = String(init?.body || "");
  const probe = body.includes("Verify this connection.");
  if (!probe && key === keys[0]) {
    return Response.json({ error: { message: "Fixture usage limit." } }, { status: 429 });
  }
  const grade = body.includes("毎朝に、水に飲む。") ? earlier : { verdict: "correct", feedback: [] };
  return Response.json({
    id: "resp_fixture",
    created_at: 1,
    model,
    status: "completed",
    output: [
      {
        type: "message",
        id: "msg_fixture",
        status: "completed",
        role: "assistant",
        content: [
          { type: "output_text", text: JSON.stringify(probe ? { ready: true } : grade), annotations: [] },
        ],
      },
    ],
    usage: { input_tokens: 10, output_tokens: 6, total_tokens: 16 },
  });
};
