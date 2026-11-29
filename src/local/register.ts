import { findAnchor, normalizeAnswer } from "../content/matching";
import type { Grade } from "../content/types";

/** Enforce register-only full credit when the model's sole edit adds the polite copula
 * and that exact edit accounts for the entire difference from a configured reference. */
export function applyRegisterRule(grade: Grade, original: string, references: readonly string[]): Grade {
  if (grade.verdict !== "retry") return grade;
  const corrections = grade.feedback.filter((item) => item.type === "correction");
  if (corrections.length !== 1) return grade;
  const [item] = corrections;
  if (!item.quote || !item.occurrence || !item.replacement) return grade;
  const start = findAnchor(original, item.quote, item.occurrence);
  if (start < 0) return grade;
  const polite = normalizeAnswer(original) + "です";
  const edited = original.slice(0, start) + item.replacement + original.slice(start + item.quote.length);
  if (normalizeAnswer(edited) !== polite || !references.some((text) => normalizeAnswer(text) === polite)) return grade;
  return {
    verdict: "correct",
    feedback: grade.feedback.map((entry) => entry === item ? {
      ...entry, type: "tip", explanation: "This ending is natural in casual speech. Add です for a polite register.",
    } : entry),
  };
}
