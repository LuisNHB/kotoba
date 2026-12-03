import type { Card, Deck, Difficulty, Feedback, Grade, Mode } from "../content";
type CardDraft = Card & { id?: string };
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
  selectedConnection: string | null;
};
export type Cursor = { cardId: string; revision: number; epoch: number; round: string; seq: number };
export type PracticeStep = { cursor: Cursor; direction: "previous" | "next" | "retry" | "continue" };
export type PracticeView = {
  deckId: string;
  name: string;
  total: number;
  completed: number;
  missed: number;
  mode: Mode;
  review: boolean;
  card: { english: string; cursor: Cursor; position: number; passed: boolean } | null;
  completionCursor: Cursor | null;
};
export type Result = { grade: Grade; switchedTo?: string; mode?: Mode };

export const conversationStarters = ["ai", "you"] as const;
export type ConversationStarter = typeof conversationStarters[number];
export const conversationModes = ["type", "speak"] as const;
export type ConversationMode = typeof conversationModes[number];
export const speechProviders = ["google", "openai"] as const;
export type SpeechProvider = typeof speechProviders[number];
export const conversationTopicLimit = 400;
export const conversationMessageLimit = 2000;
export const conversationAudioLimit = 2 * 1024 * 1024;
export const conversationRecordingMs = 30_000;
export const conversationAudioRate = 24_000;
export type ConversationSummary = { id: string; topic: string; difficulty: Difficulty };
export type ConversationTurn = {
  id: string;
  position: number;
  message: string | null;
  reply: string | null;
  feedback: Feedback[];
};
export type ConversationView = ConversationSummary & {
  mode: ConversationMode;
  speechProvider: SpeechProvider;
  starter: ConversationStarter;
  revision: number;
  turns: ConversationTurn[];
};
export type ConversationResponse = { turn: ConversationTurn; switchedTo?: string };
