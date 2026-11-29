/** Opt-in hardware evaluation. Only the fixed, published language fixtures are printed. */
import { build } from "esbuild";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: {
  app: { type: "string" },
  remove: { type: "boolean", default: false },
  download: { type: "boolean", default: false },
  browser: { type: "string" }, profile: { type: "string" }, port: { type: "string", default: "4179" },
} });
const profile = values.profile ?? await mkdtemp(path.join(tmpdir(), "kotoba-local-check-"));
const compiled = await build({
  stdin: { contents: `
    import * as local from "./src/local";
    import { gradingPrefix, gradeInput, defaultTeaching, generationInstructions, reviewInstructions } from "./src/content/prompts";
    import { gradingSchema, deckSchema, generationReviewSchema } from "./src/content/schemas";
    import { validateGrade, validateGeneratedDeck, validateGenerationReview } from "./src/content/validation";
    import { generateBatch } from "./src/shared/generation";
    import { ModelManager } from "@wllama/wllama";
    import { modelURL, silentLogger } from "./src/local/model";
    import cases from "./tests/content-language-cases.json";
    Object.assign(window,{kotobaTest:{...local,generateBatch,evictForTest: async () => {
      const m = new ModelManager({logger:silentLogger});
      const pinned = (await m.getModels()).find((file) => file.url === modelURL);
      if (!pinned) throw new Error("Missing test model");
      await pinned.remove();
    },gradingPrefix,gradeInput,defaultTeaching,gradingSchema,validateGrade,cases,generationInstructions,reviewInstructions,deckSchema,generationReviewSchema,validateGeneratedDeck,validateGenerationReview}});
  `, resolveDir: process.cwd() },
  bundle: true, platform: "browser", format: "esm", write: false, logLevel: "silent",
});
const runtimes = new Map([
  ["/local-runtime/wllama-4.0.0.wasm", await readFile("node_modules/@wllama/wllama/esm/wasm/wllama.wasm")],
  ["/local-runtime/wllama-4.0.0-compat.wasm", await readFile("node_modules/@wllama/wllama-compat/wasm/wllama.wasm")],
]);
const pageHTML = '<!doctype html><html lang="en"><title>kotoba hardware check</title><main>Evaluating the local model on published exercises.</main><script type="module" src="/__kotoba_diagnostic/app.js"></script></html>';
const server = createServer((req, res) => {
  if (req.url === "/__kotoba_diagnostic/app.js") {
    res.setHeader("Content-Type", "text/javascript"); res.end(compiled.outputFiles[0].contents);
  } else if (runtimes.has(req.url)) {
    res.setHeader("Content-Type", "application/wasm"); res.end(runtimes.get(req.url));
  } else {
    res.setHeader("Content-Type", "text/html");
    res.end(pageHTML);
  }
});
let browser;
try {
  if (values.app && new URL(values.app).hostname !== "127.0.0.1") throw new Error("Use a disposable loopback --app origin.");
  if (!values.app) {
    server.listen(Number(values.port), "127.0.0.1");
    await once(server, "listening");
  }
  browser = await chromium.launchPersistentContext(profile, {
    executablePath: values.browser, headless: false, timeout: 30_000, args: ["--no-first-run"],
  });
  const origin = values.app ? new URL(values.app).origin : `http://127.0.0.1:${values.port}`;
  if (values.app) {
    await browser.route(origin + "/__kotoba_diagnostic", (route) => route.fulfill({contentType:"text/html",body:pageHTML}));
    await browser.route(origin + "/__kotoba_diagnostic/app.js", (route) => route.fulfill({contentType:"text/javascript",body:Buffer.from(compiled.outputFiles[0].contents)}));
  }
  const page = await browser.newPage();
  await page.goto(origin + "/__kotoba_diagnostic");
  await page.waitForFunction(() => Boolean(window.kotobaTest));
  const owner = "local-hardware-fixture";
  const baseline = await page.evaluate(async ({ owner, allowDownload }) => {
    const t = window.kotobaTest;
    const status = await t.getLocalStatus(owner);
    if (!status.supported) throw new Error(status.reason);
    if (!status.consented || !status.cached) {
      if (!allowDownload) throw new Error("Pass --download to authorize 2.89 GB of device storage.");
      await t.installLocal(owner);
    }
    return { browser: navigator.userAgent, status: await t.getLocalStatus(owner) };
  }, { owner, allowDownload: values.download });
  console.log(JSON.stringify(baseline));
  // Exercise preparation, generation, reload and grade without any possible model-host request.
  let externalAttempts = 0;
  await browser.route(/^https?:\/\//, (route) => {
    if (new URL(route.request().url()).origin === origin) return route.fallback();
    externalAttempts++;
    return route.abort();
  });
  const prepare = () => page.evaluate(async (owner) => {
    const t = window.kotobaTest;
    await t.prepareLocal(owner, "1", t.gradingPrefix(t.defaultTeaching));
    return t.localMeasurements(owner);
  }, owner);
  console.log(JSON.stringify({ prewarm: await prepare() }));
  await page.evaluate((owner) => window.kotobaTest.resetLocalMeasurementPrefix(owner), owner);

  const count = await page.evaluate(() => window.kotobaTest.cases.length);
  for (let index = 0; index < count; index++) {
    const result = await page.evaluate(async ({ owner, index }) => {
      const t = window.kotobaTest;
      const c = t.cases[index];
      const input = t.gradeInput(c.english, c.references.map((text) => ({ text, register: "polite", tip: null })), c.original);
      const value = await t.gradeLocal({ owner, revision: "1", task: "grade", input, schema: t.gradingSchema, system: t.gradingPrefix(t.defaultTeaching) }, c.original);
      let validationError;
      try { t.validateGrade(value, c.original); } catch (error) { validationError = error.message; }
      return { index: index + 1, expected: c.expected.verdict, value, validationError, trace: t.localMeasurements(owner).traces.at(-1) };
    }, { owner, index }).catch((error) => ({ index: index + 1, error: error.message }));
    console.log(JSON.stringify(result));
  }
  const generation = await page.evaluate(async (owner) => {
    const t = window.kotobaTest;
    const deck = await t.generateBatch({topic:"Simple statements about writing with a pen",difficulty:"N5",count:1,previous:[]},
      async (job,validate) => validate(await t.runLocal({ ...job, owner, revision:"deck-v1", maxTokens:job.task === "generate" ? 2500 : 650 })));
    return { count: deck.cards.length, card: deck.cards[0], traces: t.localMeasurements(owner).traces.slice(-4) };
  }, owner).catch((error) => ({ error: error.message }));
  console.log(JSON.stringify({ generatedFixture: generation }));
  const changes = await page.evaluate(async (owner) => {
    const t = window.kotobaTest;
    const c = t.cases.at(-1);
    const input = t.gradeInput(c.english, c.references.map((text) => ({ text, register: "polite", tip: null })), c.original);
    const editedTeaching = t.defaultTeaching + "\nFor this diagnostic, always give a sentence-wide tip on a correct translation of Thank you very much. Set quote, occurrence and replacement to null. Use the exact explanation 'Practice check complete.'";
    const output = [];
    for (const [revision, teaching] of [[2, editedTeaching], [3, t.defaultTeaching]]) {
      const system = t.gradingPrefix(teaching);
      await t.prepareLocal(owner, revision, system);
      const value = await t.runLocal({ owner, revision, task: "grade", system, input, schema: t.gradingSchema });
      t.validateGrade(value, c.original);
      output.push({ revision, value, traces: t.localMeasurements(owner).traces.slice(-2) });
    }
    await t.clearLocalSession();
    return output;
  }, owner);
  console.log(JSON.stringify({ editAndReset: changes }));
  await page.reload();
  await page.waitForFunction(() => Boolean(window.kotobaTest));
  console.log(JSON.stringify({ recoveredFromDisk: await prepare(), externalAttempts }));
  const consent = await page.evaluate(async (owner) => {
    const t = window.kotobaTest;
    const other = owner + "-other";
    let blocked = false;
    try { await t.prepareLocal(other, 1, t.gradingPrefix(t.defaultTeaching)); } catch { blocked = true; }
    if (!blocked) throw new Error("A second account used another learner's device choice.");
    return { secondAccountBlocked: blocked, secondAccountCached: (await t.getLocalStatus(other)).cached };
  }, owner);
  console.log(JSON.stringify(consent));
  if (!values.profile || values.remove) {
    const lifecycle = await page.evaluate(async (owner) => {
      const t = window.kotobaTest;
      await t.clearLocalSession();
      // Losing only the verification receipt permits an explicit, entirely offline repair.
      localStorage.removeItem("kotoba:model:verified");
      const unverified = await t.getLocalStatus(owner);
      t.ignoreMissingLocal(owner);
      const ignored = await t.getLocalStatus(owner);
      const restored = await t.installLocal(owner);
      await t.evictForTest();
      const evicted = await t.getLocalStatus(owner);
      t.ignoreMissingLocal(owner);
      const evictedIgnored = await t.getLocalStatus(owner);
      await t.removeLocal();
      const removed = await t.getLocalStatus(owner);
      if (!unverified.missing || !ignored.ignored || !restored.cached || restored.ignored ||
          !evicted.missing || !evictedIgnored.ignored || removed.missing || removed.consented || removed.cached) {
        throw new Error("Device consent, eviction, or removal state was inconsistent.");
      }
      return {explicitRepairFromDisk:true,realFileEvictionDetected:true,ignoredForSession:true,intentionalRemovalClearedHistory:true};
    }, owner);
    console.log(JSON.stringify(lifecycle));
  }
  if (externalAttempts !== 0) throw new Error("A network request left the page after the download.");
} finally {
  await browser?.close();
  if (server.listening) server.close();
  if (!values.profile) await rm(profile, { recursive: true, force: true });
}
