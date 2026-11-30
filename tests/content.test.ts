import assert from "node:assert/strict";
import test from "node:test";
import {
  annotateAnswer, ContentError, contentLimits, deckSchema, defaultTeaching, findAnchor,
  findReference, gradeInput, gradingPrefix, gradingSchema, matchGrade, normalizeAnswer,
  starterDeck, toProviderSchema, validateDeck, validateGeneratedDeck, validateGenerationReview,
  validateGrade, type Feedback,
} from "../src/content";
import cases from "./content-language-cases.json";

function failsAt(path: string) {
  return (error: unknown) => error instanceof ContentError && error.path === path;
}

test("the ten ordered primary answers survive a portable UTF-8 JSON round trip", () => {
  const copy = validateDeck(JSON.parse(JSON.stringify(starterDeck)));
  assert.deepEqual(copy, starterDeck);
  assert.deepEqual(copy.cards.map(card => card.answers[0].text), [
    "毎朝、水を飲みます。", "これは私の本です。", "毎日、本を読みます。", "学校で勉強します。",
    "この部屋は静かです。", "このかばんは小さいです。", "バスで学校に行きます。",
    "りんごを食べます。", "昨日、パンを買いました。", "今は八時です。",
  ]);
  assert.ok(copy.cards.every(card => card.answers[0].register === "polite" && card.answers.length > 1));
  assert.deepEqual(validateGeneratedDeck(copy, { difficulty: "N5", count: 10 }), copy);
});

test("normalization ignores only formatting whitespace, canonical composition, and a final declarative stop", () => {
  assert.equal(normalizeAnswer("\n は\u3099す　で 行く. "), "ばすで行く");
  assert.equal(normalizeAnswer("Alex は 8時に来る。"), "Alexは8時に来る");
  assert.equal(normalizeAnswer("水…"), "水…");
  assert.equal(normalizeAnswer("二つ。。"), "二つ。");
  for (const [left, right] of [
    ["行く？", "行く"], ["かばん", "カバン"], ["来て", "きて"], ["入る", "人る"],
    ["きって", "きて"], ["ビール", "ビル"], ["水を飲む", "水が飲む"],
    ["昨日、行った", "昨日行った"], ["猫！", "猫"], ["８時", "8時"],
  ]) assert.notEqual(normalizeAnswer(left), normalizeAnswer(right));
  assert.equal(findReference(starterDeck.cards[5].answers, "このカバンは小さいです")?.register, "polite");
  assert.equal(findReference(starterDeck.cards[0].answers, "まいあさ、みずをのみます。"), undefined);
  assert.equal(findReference(starterDeck.cards[0].answers, "　"), undefined);
});

test("a reference hit selects only that variant's tip; plain answers have a fallback", () => {
  const answers = starterDeck.cards[1].answers;
  assert.deepEqual(matchGrade(answers[0]), { verdict: "correct", feedback: [] });
  assert.equal(matchGrade(answers[3]).feedback[0].explanation, answers[3].tip);
  const fallback = matchGrade({ text: "本だ", register: "plain", tip: null });
  assert.equal(validateGrade(fallback, "本だ").feedback[0].type, "tip");
  assert.equal(fallback.verdict, "correct");
  assert.deepEqual(matchGrade({ text: "おはようございます", register: "neutral", tip: null }).feedback, []);
  assert.deepEqual(matchGrade({ text: "おはようございます", register: "neutral", tip: "Try おはよう ございます。" }).feedback, []);
});

test("server validators reject unknown properties, bad versions and invalid fields with their location", () => {
  assert.throws(() => validateDeck({ ...starterDeck, ownerId: 52 }), failsAt(""));
  assert.throws(() => validateDeck({ ...starterDeck, schemaVersion: 2 }), failsAt("/schemaVersion"));
  assert.throws(() => validateDeck({ ...starterDeck, schemaVersion: "1" }), failsAt("/schemaVersion"));
  assert.throws(() => validateDeck({ ...starterDeck, name: "\u3000" }), failsAt("/name"));
  assert.throws(() => validateDeck({ ...starterDeck, difficulty: "N0" }), failsAt("/difficulty"));
  assert.throws(() => validateDeck({ ...starterDeck, description: "x".repeat(contentLimits.description + 1) }), failsAt("/description"));
  assert.throws(() => validateDeck({ ...starterDeck, cards: [] }), failsAt("/cards"));
  assert.throws(() => validateDeck({ ...starterDeck, cards: Array(contentLimits.cards + 1).fill(starterDeck.cards[0]) }), failsAt("/cards"));
  const deck = structuredClone(starterDeck);
  deck.cards[1].answers = [];
  assert.throws(() => validateDeck(deck), failsAt("/cards/1/answers"));
  deck.cards[1].answers = [{ text: "これは私の本です。", register: "polite", tip: null }];
  deck.cards[1].answers.push({ text: "　これは 私の本です.", register: "polite", tip: "A tip" });
  assert.throws(() => validateDeck(deck), /Card 2, answer 2, text.*Duplicates answer 1/);
  deck.cards[1].answers[1] = { text: "これは私の本だ", register: "plain", tip: " " };
  assert.throws(() => validateDeck(deck), failsAt("/cards/1/answers/1/tip"));
  deck.cards[1].answers = [{ text: "Alice が 8 時に来ます。", register: "polite", tip: null }];
  assert.equal(validateDeck(deck), deck);
  deck.cards[1].answers[0].text = "８：３０";
  assert.equal(validateDeck(deck), deck);
  deck.cards[1].answers[0].text = "some English filler";
  assert.throws(() => validateDeck(deck), failsAt("/cards/1/answers/0/text"));
});

test("generation validates requested length, level, distinct prompts, language and semantic-review coverage", () => {
  const deck = structuredClone(starterDeck);
  assert.throws(() => validateGeneratedDeck(deck, { count: 9, difficulty: "N5" }), failsAt("/cards"));
  assert.throws(() => validateGeneratedDeck(deck, { count: 10, difficulty: "N1" }), failsAt("/difficulty"));
  const settings = { count: 10, difficulty: "N5" } as const;
  deck.cards[1].english = "  i drink  water every MORNING!";
  assert.throws(() => validateGeneratedDeck(deck, settings), failsAt("/cards/1/english"));
  deck.cards[1].english = "日本語です。";
  assert.throws(() => validateGeneratedDeck(deck, settings), failsAt("/cards/1/english"));
  deck.cards[1].english = "This is Alice.";
  deck.cards[1].answers = [{ text: "Alice", register: "neutral", tip: null }];
  assert.throws(() => validateGeneratedDeck(deck, settings), failsAt("/cards/1/answers/0/text"));
  deck.cards[1].answers[0] = { text: "Aliceです。", register: "polite", tip: null };
  assert.equal(validateGeneratedDeck(deck, settings), deck);

  assert.doesNotThrow(() => validateGenerationReview({ reviews: [{ card: 2, issue: null }, { card: 1, issue: null }] }, 2));
  assert.throws(() => validateGenerationReview({ reviews: [{ card: 1, issue: null }] }, 2), failsAt("/reviews"));
  assert.throws(() => validateGenerationReview({ reviews: [{ card: 1, issue: null }, { card: 1, issue: null }] }, 2), failsAt("/reviews/1/card"));
  assert.throws(() => validateGenerationReview({ reviews: [{ card: 1, issue: "The Japanese says drink; the English says eat." }] }, 1), failsAt("/cards/0"));
});

test("an inference schema is derived from its canonical structure without mutating it", () => {
  const snapshot = JSON.stringify(deckSchema);
  const projected = toProviderSchema(deckSchema);
  assert.deepEqual(projected.required, deckSchema.required);
  assert.equal(projected.additionalProperties, false);
  const serialized = JSON.stringify(projected);
  assert.doesNotMatch(serialized, /\$ref|\$defs|minLength|minItems/);
  assert.match(serialized, /"enum":\[1\]/);
  assert.match(serialized, /"required":\["text","register","tip"\]/);
  assert.match(serialized, /"anyOf":\[\{"type":"string"\},\{"type":"null"\}\]/);
  assert.equal(JSON.stringify(deckSchema), snapshot);
  assert.deepEqual(toProviderSchema(gradingSchema).required, ["verdict", "feedback"]);
});

test("fresh exercises keep independent original text and reuse the exact same instructions", () => {
  const prefix = gradingPrefix(defaultTeaching);
  const [, cardB] = starterDeck.cards;
  const original = "  これは　Alexの本です。 ";
  const exercise = gradeInput(cardB.english, cardB.answers, original);
  assert.deepEqual(JSON.parse(exercise), { english: cardB.english, references: cardB.answers.map(answer => answer.text), original });
  assert.ok(!prefix.includes(original));
  assert.ok(!exercise.includes(starterDeck.cards[0].english));
  assert.deepEqual(JSON.parse(prefix.split("Grading v1 response schema\n")[1].split("\n\nExamples\n")[0]), gradingSchema);
  assert.equal(gradingPrefix(defaultTeaching), prefix);
  assert.notEqual(gradingPrefix("Use a conversational tone."), prefix);
  assert.ok(gradingPrefix("Use a conversational tone.").includes("Use a conversational tone."));
});

test("examples supplied to the grader demonstrate valid, self-contained corrections", () => {
  const prefix = gradingPrefix("Use a conversational tone.");
  const examples = JSON.parse(prefix.split("\n\nExamples\n").at(-1)!) as {
    original: string;
    references: string[];
    result: unknown;
  }[];
  const grades = new Map(examples.map(({ original, references, result }) => [
    original, validateGrade(result, original, references.map(text => ({ text, register: "neutral", tip: null }))),
  ]));
  assert.match(grades.get("お金でなですか")!.feedback[0].explanation, /お金で can mean .* while いくら asks for the amount/);
  assert.deepEqual(grades.get("トイェてで毒にいる")!.feedback.map(item => item.quote), ["トイェ", "毒にいる"]);
  assert.equal(grades.get("今日は休みから家にいます。")!.feedback[0].replacement, "休みだ");
  assert.equal(grades.get("これは静か部屋です")!.feedback[0].replacement, "静かな");
  assert.deepEqual(grades.get("私は毎日、日本語を学んでいます。"), { verdict: "correct", feedback: [] });
  assert.equal(grades.get("これは私の本です。")!.feedback[0].replacement, "あなた");
  for (const grade of grades.values()) {
    for (const item of grade.feedback) {
      assert.equal(item.explanation.match(/[.!?](?:\s|$)/g)?.length, 1, item.explanation);
    }
  }
});

test("every reviewed Japanese example has a conforming verdict, linked edits and nonempty review criteria", () => {
  assert.equal(cases.length, 15);
  for (const item of cases) {
    const grade = validateGrade(item.expected, item.original, item.references.map(text => ({ text, register: "neutral", tip: null })));
    assert.equal(grade.verdict, item.expected.verdict);
    const segments = annotateAnswer(item.original, grade.feedback);
    assert.equal(segments.map(segment => segment.text).join(""), item.original);
    assert.ok(item.requiredPoints.length > 0);
    grade.feedback.forEach((feedback, i) => {
      if (feedback.quote !== null) {
        assert.equal(segments.filter(s => s.markers.includes(i + 1)).map(s => s.text).join(""), feedback.quote);
      }
    });
  }
  const synonym = cases.find(c => c.original.includes("学んでいます"))!;
  assert.equal(findReference(synonym.references.map(text => ({ text, register: "polite", tip: null })), synonym.original), undefined);
  assert.equal(synonym.expected.verdict, "correct");
});

test("malformed verdicts, contradictory feedback, absent anchors and unsupported fields are rejected", () => {
  const original = "学校 に行く";
  const correction: Feedback = { type: "correction", quote: "に", occurrence: 1, replacement: "で", explanation: "Mark the action location with で." };
  assert.throws(() => validateGrade("bad JSON", original), ContentError);
  assert.throws(() => validateGrade({ verdict: "wrong", feedback: [] }, original), failsAt("/verdict"));
  assert.throws(() => validateGrade({ verdict: "retry", feedback: [] }, original), failsAt("/verdict"));
  assert.throws(() => validateGrade({ verdict: "correct", feedback: [correction] }, original), failsAt("/verdict"));
  for (const invalid of [
    { occurrence: 0 }, { occurrence: 2 }, { occurrence: null }, { quote: null }, { quote: "" },
    { quote: "校に" }, { quote: "に", explanation: " " }, { explanation: "「で」を使います。" },
    { replacement: "に" }, { category: "particle" },
  ]) assert.throws(() => validateGrade({ verdict: "retry", feedback: [{ ...correction, ...invalid }] }, original), ContentError);
});

test("annotation finds the second occurrence and handles spaces, adjoining edits and whole-sentence tips", () => {
  const original = " 七時に、学校 に 静か部屋だ。 ";
  const feedback: Feedback[] = [
    { type: "correction", quote: "に", occurrence: 2, replacement: "で", explanation: "Use で for the location." },
    { type: "correction", quote: "静か", occurrence: 1, replacement: "静かな", explanation: "Add な before the noun." },
    { type: "correction", quote: "部屋", occurrence: 1, replacement: "", explanation: "Remove the extra noun." },
    { type: "tip", quote: null, occurrence: null, replacement: null, explanation: "Use a polite ending in a formal setting." },
  ];
  const segments = annotateAnswer(original, feedback);
  assert.deepEqual(segments.map(s => [s.text, s.markers]), [
    [" 七時に、学校 ", []], ["に", [1]], [" ", []], ["静か", [2]], ["部屋", [3]], ["だ。 ", []],
  ]);
  assert.equal(findAnchor("あああ", "ああ", 2), 1);
  assert.deepEqual(annotateAnswer("静かな", [
    { ...feedback[1], quote: "静かな" }, { ...feedback[1], quote: "かな" },
  ]), [
    { text: "静", markers: [1], starts: [1] }, { text: "かな", markers: [1, 2], starts: [2] },
  ]);
});

test("grading accepts sentence-wide corrections and rejects whole-sentence quotes or revealed answers", () => {
  const original = "学校に勉強します。";
  const answers = [{ text: "学校で勉強します。", register: "polite", tip: null }] as const;
  const correction: Feedback = {
    type: "correction", quote: "に", occurrence: 1, replacement: "で",
    explanation: "Use で because the school is where you study.",
  };
  const check = (item: Partial<Feedback>) =>
    validateGrade({ verdict: "retry", feedback: [{ ...correction, ...item }] }, original, answers);
  assert.equal(check({}).feedback[0].replacement, "で");
  assert.equal(check({ replacement: null }).feedback[0].quote, "に");
  const wholeSentence = check({ quote: null, occurrence: null, replacement: null });
  assert.equal(wholeSentence.verdict, "retry");
  assert.deepEqual(annotateAnswer(original, wholeSentence.feedback), [{ text: original, markers: [], starts: [] }]);
  assert.throws(() => check({ quote: null, occurrence: null }), failsAt("/feedback/0/replacement"));
  assert.throws(() => check({ quote: null, occurrence: null, replacement: "" }), failsAt("/feedback/0/replacement"));
  assert.throws(() => check({ quote: original, replacement: null }), failsAt("/feedback/0/quote"));
  assert.throws(() => check({ quote: original.slice(0, -1), replacement: "学校で学びます" }), failsAt("/feedback/0/quote"));
  assert.throws(() => check({ replacement: "学校で勉強します" }), failsAt("/feedback/0/replacement"));
  assert.throws(() => check({ explanation: "Say 「学校 で、勉強します」。" }), failsAt("/feedback/0/explanation"));
});

test("generated register tags match explicit polite predicates while authored tags and plain ます verbs round-trip", () => {
  const spec = { difficulty: "N5" as const, count: 1 };
  const deck = { ...starterDeck, cards: [{ english: "I write with a pen.", answers: [{ text: "ペンで書きます。", register: "neutral", tip: null }] }] };
  assert.deepEqual(validateDeck(deck), deck);
  for (const text of ["ペンで書きます。", "これは私の本です。", "学校にいませんでした。", "今、勉強しています。", "授業を始めました。", "窓を開けてください。", "机にノートがあります。", "宿題をやります。", "いっしょに行きましょう。"]) {
    deck.cards[0].answers[0].text = text;
    assert.throws(() => validateGeneratedDeck(deck, spec), failsAt("/cards/0/answers/0/register"));
  }
  for (const text of ["目を覚ます。", "昨日、目を覚ました。"]) {
    deck.cards[0].answers[0] = { text, register: "plain", tip: null };
    assert.deepEqual(validateGeneratedDeck(deck, spec), deck);
  }
});
