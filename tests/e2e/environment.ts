import { tmpdir } from "node:os";
import { join } from "node:path";

export const origin = "http://127.0.0.1:3210";
const run = process.env.KOTOBA_E2E_RUN;
if (!run || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(run)) {
  throw new Error("Start browser tests through Playwright so they use a fresh database.");
}
export const directory = join(tmpdir(), "kotoba-e2e-" + run);
export const database = join(directory, "study.sqlite");
