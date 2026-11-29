export type Difficulty = "N5" | "N4" | "N3" | "N2" | "N1";
export type Register = "polite" | "plain" | "neutral";
export type Mode = "none" | "local" | "external";

export interface Answer {
  text: string;
  register: Register;
  tip: string | null;
}

export interface Card {
  english: string;
  answers: Answer[];
}

export interface Deck {
  schemaVersion: 1;
  name: string;
  difficulty: Difficulty;
  description: string;
  cards: Card[];
}

export interface Feedback {
  type: "correction" | "tip";
  quote: string | null;
  occurrence: number | null;
  replacement: string | null;
  explanation: string;
}

export interface Grade {
  verdict: "correct" | "retry";
  feedback: Feedback[];
}

export interface GenerationReview {
  reviews: { card: number; issue: string | null }[];
}
