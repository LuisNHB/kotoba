import Ajv2020 from "ajv/dist/2020.js";
import type { ErrorObject, ValidateFunction } from "ajv";
import { containsReference, findAnchor, normalizeAnswer, normalizeFeedbackText } from "./matching";
import { deckSchema, gradingSchema, generationReviewSchema } from "./schemas";
import type { Answer, Deck, Difficulty, GenerationReview, Grade } from "./types";

const ajv = new Ajv2020({ ownProperties: true });
const deckShape = ajv.compile<Deck>(deckSchema);
const gradeShape = ajv.compile<Grade>(gradingSchema);
const reviewShape = ajv.compile<GenerationReview>(generationReviewSchema);

export const contentLimits = {
  name: 120, description: 480, cards: 500, english: 1000,
  variants: 24, answer: 1200, tip: 600, feedbackItems: 30, explanation: 1000,
} as const;

function fieldName(path: string): string {
  const parts = path.split("/").slice(1);
  const labels: string[] = [];
  const singular: Record<string, string> = { cards: "card", answers: "answer", feedback: "feedback item", reviews: "review" };
  for (let i = 0; i < parts.length; i++) {
    if (Object.hasOwn(singular, parts[i]) && /^\d+$/.test(parts[i + 1] ?? "")) {
      labels.push(`${singular[parts[i]]} ${Number(parts[i + 1]) + 1}`);
      i++;
    } else {
      labels.push(parts[i]);
    }
  }
  const label = labels.join(", ");
  return label ? label[0].toUpperCase() + label.slice(1) : "Content";
}

export class ContentError extends Error {
  readonly path: string;

  constructor(path: string, problem: string) {
    super(`${fieldName(path)} — ${problem}`);
    this.name = "ContentError";
    this.path = path;
  }
}

function shapeProblem(error: ErrorObject): ContentError {
  const path = error.instancePath;
  if (error.keyword === "required") return new ContentError(`${path}/${error.params.missingProperty}`, "This field is required.");
  if (error.keyword === "additionalProperties") return new ContentError(path, `Unexpected field “${String(error.params.additionalProperty).slice(0, 80)}”.`);
  if (error.keyword === "enum") return new ContentError(path, `Choose one of ${error.params.allowedValues.join(", ")}.`);
  if (error.keyword === "const") return new ContentError(path, `Expected ${error.params.allowedValue}.`);
  return new ContentError(path, error.message ?? "Invalid value.");
}

function validated<T>(validate: ValidateFunction<T>, value: unknown): T {
  if (validate(value)) return value;
  const [error] = validate.errors ?? [];
  throw error ? shapeProblem(error) : new ContentError("", "Invalid content.");
}

const japaneseScript = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;
const latinScript = /\p{Script=Latin}/u;

/** Times and numerals can stand on their own in either language. */
function numericExpression(text: string): boolean {
  return /\p{N}/u.test(text) && /^[\p{N}\s:：.,、。．/／%％+-]+$/u.test(text);
}

function nonblank(text: string, path: string, maximum: number): void {
  if (text.length > maximum) throw new ContentError(path, `Use at most ${maximum} characters.`);
  if (!text.replace(/[\p{White_Space}\p{Default_Ignorable_Code_Point}]/gu, "")) {
    throw new ContentError(path, "Enter some text.");
  }
}

export function validateDeck(value: unknown): Deck {
  const deck = validated(deckShape, value);
  nonblank(deck.name, "/name", contentLimits.name);
  nonblank(deck.description, "/description", contentLimits.description);
  if (deck.cards.length > contentLimits.cards) throw new ContentError("/cards", `Use at most ${contentLimits.cards} cards.`);
  deck.cards.forEach((card, i) => {
    const path = `/cards/${i}`;
    nonblank(card.english, `${path}/english`, contentLimits.english);
    if (!latinScript.test(card.english) && !numericExpression(card.english)) {
      throw new ContentError(`${path}/english`, "Write the exercise in English.");
    }
    if (card.answers.length > contentLimits.variants) {
      throw new ContentError(`${path}/answers`, `Use at most ${contentLimits.variants} answers per card.`);
    }
    const seen = new Map<string, number>();
    card.answers.forEach((answer, j) => {
      const prefix = `${path}/answers/${j}`;
      nonblank(answer.text, `${prefix}/text`, contentLimits.answer);
      const normalized = normalizeAnswer(answer.text);
      if (!japaneseScript.test(answer.text) && !numericExpression(answer.text)) {
        throw new ContentError(`${prefix}/text`, "Provide a Japanese answer. Names and numbers can be included.");
      }
      if (seen.has(normalized)) throw new ContentError(`${prefix}/text`, `Duplicates answer ${seen.get(normalized)} after normalization.`);
      seen.set(normalized, j + 1);
      if (answer.tip !== null) nonblank(answer.tip, `${prefix}/tip`, contentLimits.tip);
    });
  });
  return deck;
}

export function validateGrade(value: unknown, original: string, answers: readonly Answer[] = []): Grade {
  const grade = validated(gradeShape, value);
  if (grade.feedback.length > contentLimits.feedbackItems) throw new ContentError("/feedback", "Too many feedback items.");
  const originalText = normalizeFeedbackText(original);
  grade.feedback.forEach((item, i) => {
    const path = `/feedback/${i}`;
    nonblank(item.explanation, `${path}/explanation`, contentLimits.explanation);
    if (!latinScript.test(item.explanation)) {
      throw new ContentError(`${path}/explanation`, "Explain the change in English.");
    }
    if ((item.quote === null) !== (item.occurrence === null)) {
      throw new ContentError(`${path}/occurrence`, "A quoted substring needs an occurrence. An unanchored tip uses null for both fields.");
    }
    if (item.quote === null && (grade.verdict === "retry" || item.replacement !== null)) {
      throw new ContentError(`${path}/quote`, "Anchor the feedback to the part of the answer it addresses.");
    }
    if (item.quote !== null && item.occurrence !== null && findAnchor(original, item.quote, item.occurrence) < 0) {
      throw new ContentError(`${path}/quote`, "The quoted occurrence is missing from the original answer.");
    }
    if (item.replacement !== null && item.replacement.length > contentLimits.answer) {
      throw new ContentError(`${path}/replacement`, "The proposed replacement is too long.");
    }
    if (item.type === "correction" && item.quote !== null && item.quote === item.replacement) {
      throw new ContentError(`${path}/replacement`, "A proposed correction must change the quoted text.");
    }
    if (item.replacement !== null && item.quote !== null && normalizeFeedbackText(item.quote) === originalText) {
      throw new ContentError(`${path}/replacement`, "Give a hint when the edit would replace the whole answer.");
    }
    for (const field of ["replacement", "explanation"] as const) {
      const text = item[field];
      if (text && containsReference(text, answers)) {
        throw new ContentError(`${path}/${field}`, "Give a local edit or hint without revealing the full answer.");
      }
    }
  });
  const hasCorrection = grade.feedback.some(item => item.type === "correction");
  if ((grade.verdict === "retry") !== hasCorrection) {
    throw new ContentError("/verdict", "A retry needs a correction. All feedback on a correct answer must be tips.");
  }
  return grade;
}

// Selectively flag explicit polite predicates in generated text. A plain verb such as
// 覚ます (or its past 覚ました) shares the bare ます suffix, so that suffix alone is insufficient.
const explicitPoliteEnding = /(?:です|でした|でしょう|ください|ましょう|ません(?:でした)?|(?:し|てい|でい|あり|やり|ござい|でき|ておき|[\p{Script=Han}][いきぎちにびみりえけげせぜてでねべめれ])ま(?:す|した))(?:よね|[かよね])?[。.!?！？]*$/u;

export function correctGeneratedRegisters(value: unknown): Deck {
  const deck = validateDeck(value);
  return {
    ...deck,
    cards: deck.cards.map((card) => ({
      ...card,
      answers: card.answers.map((answer) =>
        answer.register !== "polite" && explicitPoliteEnding.test(answer.text.trim())
          ? { ...answer, register: "polite" }
          : answer
      ),
    })),
  };
}

export function validateGeneratedDeck(value: unknown, requested: { difficulty: Difficulty; count: number }): Deck {
  const deck = validateDeck(value);
  if (deck.difficulty !== requested.difficulty) throw new ContentError("/difficulty", `Expected ${requested.difficulty}.`);
  if (deck.cards.length !== requested.count) throw new ContentError("/cards", `Expected ${requested.count} sentences, received ${deck.cards.length}.`);
  const prompts = new Map<string, number>();
  deck.cards.forEach((card, i) => {
    const path = `/cards/${i}`;
    if (!latinScript.test(card.english)) throw new ContentError(`${path}/english`, "Generate a sentence in English.");
    card.answers.forEach((answer, index) => {
      if (answer.register !== "polite" && explicitPoliteEnding.test(answer.text.trim())) {
        throw new ContentError(`${path}/answers/${index}/register`, "The sentence has a polite ending. Tag this variant polite or provide a natural variant in the requested register.");
      }
    });
    const key = card.english.normalize("NFC").trim().replace(/\s+/gu, " ").replace(/[.!?]+$/u, "").replace(/[’‘]/gu, "'").toLowerCase();
    if (prompts.has(key)) throw new ContentError(`${path}/english`, `Repeats the prompt on card ${prompts.get(key)}.`);
    prompts.set(key, i + 1);
  });
  return deck;
}

/** Every English/Japanese pair must have received a semantic check in a fresh model request. */
export function validateGenerationReview(value: unknown, count: number): void {
  const { reviews } = validated(reviewShape, value);
  if (reviews.length !== count) throw new ContentError("/reviews", `The reviewer must check all ${count} cards.`);
  const covered = new Set<number>();
  for (const [i, review] of reviews.entries()) {
    if (review.card > count || covered.has(review.card)) {
      throw new ContentError(`/reviews/${i}/card`, "Provide exactly one review for each card number.");
    }
    covered.add(review.card);
    if (review.issue !== null) {
      nonblank(review.issue, `/reviews/${i}/issue`, contentLimits.explanation);
      throw new ContentError(`/cards/${review.card - 1}`, review.issue);
    }
  }
}
