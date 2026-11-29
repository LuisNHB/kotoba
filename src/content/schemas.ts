import deckSchema from "./deck-v1.schema.json";
import gradingSchema from "./grading-v1.schema.json";
import type { Difficulty, Register } from "./types";
import generationReviewSchema from "./generation-review.schema.json";

export { deckSchema, gradingSchema, generationReviewSchema };
export const deckVersion = deckSchema.properties.schemaVersion.const as 1;
export const deckDifficulties = deckSchema.properties.difficulty.enum as readonly Difficulty[];
export const answerRegisters = deckSchema.$defs.answer.properties.register.enum as readonly Register[];

type SchemaObject = Record<string, unknown>;

/** Flatten our canonical schemas into the subset shared by the inference adapters. */
export function toProviderSchema(source: SchemaObject): SchemaObject {
  const definitions = source.$defs as Record<string, SchemaObject> | undefined;
  function project(node: SchemaObject): SchemaObject {
    if (typeof node.$ref === "string") {
      const match = /^#\/\$defs\/([A-Za-z0-9_-]+)$/.exec(node.$ref);
      const definition = match && definitions?.[match[1]];
      if (!definition) throw new Error("Unresolved reference in application schema.");
      return project(definition);
    }
    if (Array.isArray(node.type)) {
      return { anyOf: node.type.map((type: string) => ({ type })) };
    }
    const result: SchemaObject = { type: node.type };
    if ("const" in node) result.enum = [node.const];
    if (node.enum) result.enum = node.enum;
    if (node.properties) {
      result.properties = Object.fromEntries(
        Object.entries(node.properties as Record<string, SchemaObject>).map(([field, child]) => [
          field,
          project(child),
        ]),
      );
      result.required = node.required;
      result.additionalProperties = node.additionalProperties;
    }
    if (node.items) result.items = project(node.items as SchemaObject);
    return result;
  }
  return project(source);
}
