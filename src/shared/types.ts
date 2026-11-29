import type { Answer, Card, Deck, Difficulty, Grade, Mode } from "../content";
export type CardDraft = Card & { id?: string };
export type EditorDeck = Omit<Deck, "cards"> & { id?: string; version?: number; cards: CardDraft[] };
export type DeckSummary = {
  id: string;
  name: string;
  description: string;
  difficulty: Difficulty;
  total: number;
  completed: number;
  attempted: number;
  firstCorrect: number;
};
export type DayCount = { day: string; count: number; deckId: string };
export type Settings = {
  id: string;
  username: string;
  theme: "light" | "dark";
  mode: Mode;
  onboarded: boolean;
  teaching: string;
  promptRevision: number;
  selectedConnection: string | null;
};
export type Cursor = { cardId: string; revision: number; epoch: number; round: string; seq: number };
export type PracticeView = {
  deckId: string;
  name: string;
  total: number;
  completed: number;
  missed: number;
  mode: Mode;
  review: boolean;
  card: { english: string; cursor: Cursor } | null;
};
export type Result = { kind: "result"; grade: Grade; references?: Answer[]; switchedTo?: string; mode: Mode };
export type LocalTask = { kind: "local"; id: string; system: string; input: string; revision: string };
