import starter from "./everyday-japanese.json";
import type { Deck } from "./types";

// The exact portable file is validated in the content tests and again when imported.
export const starterDeck = starter as Deck;
export * from "./types";
export * from "./schemas";
export * from "./matching";
export * from "./prompts";
export * from "./validation";
