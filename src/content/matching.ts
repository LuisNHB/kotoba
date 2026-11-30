import type { Answer, Feedback, Grade } from "./types";

export function englishPromptKey(text: string): string {
  return text.normalize("NFC").toLowerCase().replace(/[.!?\s]+$/u, "")
    .trim().replace(/\s+/gu, " ").replace(/[’‘]/gu, "'");
}

export function normalizeAnswer(text: string): string {
  return text.normalize("NFC").trim().replace(/[\p{Zs}\t\r\n]/gu, "").replace(/[。.]$/u, "");
}

export function findReference(answers: readonly Answer[], input: string): Answer | undefined {
  const normalized = normalizeAnswer(input);
  if (!normalized) return undefined;
  return answers.find((answer) => normalizeAnswer(answer.text) === normalized);
}

export function normalizeFeedbackText(text: string): string {
  return text.normalize("NFKC").replace(/[\p{White_Space}\p{Punctuation}\p{Default_Ignorable_Code_Point}]/gu, "");
}

export function containsReference(text: string, answers: readonly Answer[]): boolean {
  const comparable = normalizeFeedbackText(text);
  return answers.some((answer) => {
    const reference = normalizeFeedbackText(answer.text);
    return reference.length > 0 && comparable.includes(reference);
  });
}

/** This feedback is authored/deterministic and only appears on a reference hit in an AI mode. */
export function matchGrade(variant: Answer, answers: readonly Answer[] = [variant]): Grade {
  const explanation = variant.tip && !containsReference(variant.tip, answers) ? variant.tip : (variant.register === "plain"
    ? "This is natural in casual speech. Use a polite ending in a more formal conversation."
    : null);
  return {
    verdict: "correct",
    feedback: explanation
      ? [{ type: "tip", quote: null, occurrence: null, replacement: null, explanation }]
      : [],
  };
}

/** Occurrences count literal start positions left to right, even when substrings overlap. */
export function findAnchor(original: string, quote: string, occurrence: number): number {
  if (!quote || !Number.isSafeInteger(occurrence) || occurrence < 1) return -1;
  let start = -1;
  for (let count = 0; count < occurrence; count++) {
    start = original.indexOf(quote, start + 1);
    if (start === -1) return -1;
  }
  return start;
}

export interface AnswerSegment {
  text: string;
  /** One-based feedback numbers that underline this segment. */
  markers: number[];
  /** Paint each number once, even when anchors overlap. */
  starts: number[];
}

/** Whole-sentence notes keep their numbers in the feedback list and have no substring. */
export function annotateAnswer(original: string, feedback: readonly Feedback[]): AnswerSegment[] {
  const ranges = feedback.flatMap((item, index) => {
    if (item.quote === null || item.occurrence === null) return [];
    const start = findAnchor(original, item.quote, item.occurrence);
    return start < 0 ? [] : [{ start, end: start + item.quote.length, marker: index + 1 }];
  });
  const boundaries = [...new Set([0, original.length, ...ranges.flatMap(r => [r.start, r.end])])]
    .sort((a, b) => a - b);
  return boundaries.slice(0, -1).map((start, index) => ({
    text: original.slice(start, boundaries[index + 1]),
    markers: ranges.filter(r => r.start <= start && start < r.end).map(r => r.marker),
    starts: ranges.filter(r => r.start === start).map(r => r.marker),
  }));
}
