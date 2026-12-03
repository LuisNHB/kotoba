// This fetch shim is loaded only by the disposable Playwright server.
import starter from "../../src/content/everyday-japanese.json" with { type: "json" };

const model = "gpt-fixture-mini";
const deckModel = "gpt-4.1";
const deck = { ...starter, name: "Grading model fixture", cards: starter.cards.slice(0, 1) };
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
const badAnchor = {
  ...earlier,
  feedback: [{
    ...earlier.feedback[0],
    occurrence: 3,
  }],
};
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin !== "https://api.openai.com") return request(input, init);
  const key = new Headers(init?.headers).get("authorization");
  if (!keys.includes(key))
    return Response.json({ error: { message: "Invalid fixture key." } }, { status: 401 });
  if (url.pathname === "/v1/models") return Response.json({ data: [{ id: model }, { id: deckModel }] });
  if (url.pathname !== "/v1/responses") return new Response(null, { status: 404 });
  const body = String(init?.body || "");
  const parsed = JSON.parse(body);
  const requestedModel = parsed.model;
  const probe = body.includes("Verify this connection.");
  const generating = body.includes("Create one English-to-Japanese practice deck");
  const reviewing = body.includes("Check the supplied English-to-Japanese deck");
  if (!probe && key === keys[0]) {
    return Response.json({ error: { message: "Fixture usage limit." } }, { status: 429 });
  }
  let value = { verdict: "correct", feedback: [] };
  if (generating || reviewing) {
    if (requestedModel !== deckModel) {
      return Response.json({ error: { message: "Expected the saved grading model." } }, { status: 403 });
    }
    value = generating ? deck : { reviews: [{ card: 1, issue: null }] };
  } else if (body.includes("Be a Japanese conversation partner.")) {
    const text = parsed.input.findLast((entry) => entry.role === "user").content[0].text;
    const { message, topic, difficulty, history } = JSON.parse(text);
    const opening = "こんにちは。お茶は好きですか。";
    if (topic === "Talking about tea" && difficulty !== "N4") {
      return Response.json({ error: { message: "Expected the saved conversation difficulty." } }, { status: 403 });
    }
    if (message === null) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      value = { reply: opening, feedback: [] };
    } else if (message === "毎朝に、水に飲む。") {
      value = { reply: null, feedback: earlier.feedback };
    } else if (message === "毎朝、水を飲みます。") {
      if (history.length !== 1 || history[0].reply !== opening || history[0].message !== null) {
        return Response.json({ error: { message: "Expected the accepted opening as context." } }, { status: 403 });
      }
      value = { reply: "そうですか。朝はお茶も飲みますか。", feedback: [] };
    } else {
      value = { reply: "しとしと降る雨も、京都の街並みにはよく似合いますね。", feedback: [] };
    }
  } else if (body.includes("毎朝に、水に飲む。")) {
    value = body.includes("Recheck every field") ? earlier : badAnchor;
  } else if (body.includes("公園へ行きました。")) {
    value = {
      verdict: "retry",
      feedback: [{
        type: "correction",
        quote: "公園へ行きました。",
        occurrence: 1,
        replacement: "毎日、本を読みます。",
        explanation: "The sentence describes a past trip to the park, while the prompt calls for a daily reading habit.",
      }],
    };
  }
  return Response.json({
    id: "resp_fixture",
    created_at: 1,
    model: requestedModel,
    status: "completed",
    output: [
      {
        type: "message",
        id: "msg_fixture",
        status: "completed",
        role: "assistant",
        content: [
          { type: "output_text", text: JSON.stringify(probe ? { ready: true } : value), annotations: [] },
        ],
      },
    ],
    usage: { input_tokens: 10, output_tokens: 6, total_tokens: 16 },
  });
};
