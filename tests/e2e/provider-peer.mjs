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
      explanation: "Remove に after 毎朝. 毎朝 already tells you when you drink, while a clock time such as 七時 can take に.",
    },
    {
      type: "correction",
      quote: "に",
      occurrence: 2,
      replacement: "を",
      explanation: "Change 水に to 水を. Water is what you drink, so を marks it as the object of 飲む.",
    },
  ],
};
const spoiler = {
  ...earlier,
  feedback: [{
    ...earlier.feedback[0],
    explanation: "Write 毎朝、水を飲みます。 because 毎朝 already gives the time.",
  }],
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
  let grade = { verdict: "correct", feedback: [] };
  if (body.includes("毎朝に、水に飲む。")) {
    grade = body.includes("Recheck every field") ? earlier : spoiler;
  } else if (body.includes("公園へ行きました。")) {
    grade = {
      verdict: "retry",
      feedback: [{
        type: "correction",
        quote: null,
        occurrence: null,
        replacement: null,
        explanation: "The sentence describes a past trip to the park, while the prompt calls for a daily reading habit.",
      }],
    };
  }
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
