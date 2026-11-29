import {
  ContentError,
  correctGeneratedRegisters,
  deckSchema,
  generationInstructions,
  generationReviewSchema,
  reviewInstructions,
  validateGeneratedDeck,
  validateGenerationReview,
  type Deck,
  type Difficulty,
} from "../content";
import { insist } from "./errors";

export type BatchSpec = { topic: string; difficulty: Difficulty; count: number; previous: string[] };
export type ModelJob = { task: "generate" | "review"; system: string; input: string; schema: object };
export type GenerateModel = (job: ModelJob, validate: (value: unknown) => unknown) => Promise<unknown>;
export const batchSize = 4;
export async function generateBatch(spec: BatchSpec, model: GenerateModel): Promise<Deck> {
  insist(spec.topic.trim().length > 0 && spec.topic.length <= 400, "Enter a topic of up to 400 characters.");
  insist(Number.isInteger(spec.count) && spec.count >= 1 && spec.count <= batchSize, "Invalid batch size.");
  // The full set guards uniqueness. Only send recent prompt text that fits comfortably in the model's context.
  const earlier = new Set(spec.previous.map(englishKey));
  const excludeEnglish: string[] = [];
  let remaining = 4_000;
  for (const prompt of spec.previous.toReversed()) {
    remaining -= prompt.length + 4;
    if (remaining < 0) break;
    excludeEnglish.unshift(prompt);
  }
  let repair: { previousOutput?: Deck; problem: string } | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    let deck: Deck | undefined;
    try {
      const payload = {
        topic: spec.topic,
        difficulty: spec.difficulty,
        sentenceCount: spec.count,
        excludeEnglish,
        repair,
      };
      const validate = (value: unknown) => {
        const candidate = validateGeneratedDeck(correctGeneratedRegisters(value), spec);
        candidate.cards.forEach((c, i) => {
          if (earlier.has(englishKey(c.english)))
            throw new ContentError(
              "/cards/" + i + "/english",
              `This prompt repeats an earlier batch: ${c.english}`,
            );
        });
        return candidate;
      };
      deck = validate(
        await model(
          {
            task: "generate",
            system: generationInstructions,
            input: JSON.stringify(payload),
            schema: deckSchema,
          },
          validate,
        ),
      );
      // A well-formed mistranslation needs a content repair, using the reviewer's precise diagnosis.
      const review = await model(
        {
          task: "review",
          system: reviewInstructions,
          input: JSON.stringify(deck),
          schema: generationReviewSchema,
        },
        (value) => value,
      );
      validateGenerationReview(review, spec.count);
      return deck;
    } catch (error) {
      if (
        attempt === 1 ||
        !(error instanceof ContentError || (error instanceof Error && error.name === "InvalidLocalOutput"))
      )
        throw error;
      repair = {
        previousOutput: deck,
        problem: error instanceof Error ? error.message.slice(0, 1000) : "Produce a valid deck.",
      };
    }
  }
  throw new Error("Deck generation failed.");
}
function englishKey(text: string) {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[.!?\s]+$/u, "")
    .trim()
    .replace(/\s+/gu, " ")
    .replace(/[’‘]/gu, "'");
}
