/** Real local inference through a separately running, disposable kotoba instance. */
import { chromium, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { resolve } from "node:path";

const { values } = parseArgs({ options: {
  profile: { type: "string" }, database: { type: "string" }, origin: { type: "string" },
  browser: { type: "string" }, download: { type: "boolean" }, remove: { type: "boolean" },
} });
if (!values.database || !values.origin || !values.profile || new URL(values.origin).hostname !== "127.0.0.1") {
  throw new Error("Pass the loopback --origin, --database of a running disposable site, and its dedicated --profile.");
}
const origin = new URL(values.origin).origin;
const invited = execFileSync(process.execPath, ["--import", "tsx", "scripts/invite.ts"], {
  env: { ...process.env, KOTOBA_DB: resolve(values.database), APP_ORIGIN: origin }, encoding: "utf8",
}).trim().split("\n").at(-1);
const browser = await chromium.launchPersistentContext(values.profile, {
  executablePath: values.browser, headless: false, args: ["--no-first-run"],
});
try {
  await browser.clearCookies({domain: "127.0.0.1"});
  const page = await browser.newPage();
  for (const other of browser.pages()) if (other !== page) await other.close();
  page.setDefaultTimeout(120_000);
  const fixture = {
    schemaVersion: 1, name: "Local grading screen check", description: "Two short reviewed exercises.",
    difficulty: "N5", cards: [
      { english: "I study Japanese every day.", answers: [{ text: "毎日、日本語を勉強します。", register: "polite", tip: null }] },
      { english: "I drink water.", answers: [{ text: "水を飲みます。", register: "polite", tip: null }] },
    ],
  };
  const allowModelDownload = values.download;
  let external = 0;
  await browser.route(/^https?:\/\//, (route) => {
    const url = new URL(route.request().url());
    if (url.origin === origin || allowModelDownload && (url.hostname === "huggingface.co" || url.hostname.endsWith(".hf.co"))) {
      return route.continue();
    }
    external++;
    return route.abort();
  });
  await page.goto(invited);
  await page.getByRole("textbox", { name: "Username" }).fill("gpu_" + randomBytes(6).toString("hex"));
  await page.locator('input[name="password"]').fill(randomBytes(24).toString("base64url"));
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await page.getByRole("heading", {name: "Your practice"}).waitFor();
  await page.waitForLoadState("networkidle");
  await page.getByText("Download a local model", {exact:true}).click();
  await page.waitForURL("**/settings#local-model");
  const section = page.locator("#local-model");
  await expect(section.locator(".device-state")).not.toHaveText("Checking this device…", { timeout: 60_000 });
  if (await section.getByRole("button", { name: "Use on this device" }).count()) {
    await section.getByRole("button", { name: "Use on this device" }).click();
  } else {
    if (!allowModelDownload) throw new Error("No previously installed verified model exists on this origin. Use --download to give device consent.");
    await section.getByRole("button", { name: "Download local model" }).click();
    await page.getByRole("button", { name: "Download 2.89 GB" }).click();
  }
  await expect(section.locator(".device-state")).toContainText("Installed and available", { timeout: 600_000 });
  await page.getByRole("link", { name: "Decks", exact: true }).click();
  await page.getByRole("button", { name: "Import JSON" }).click();
  await page.getByLabel("Deck v1 JSON file").setInputFiles({ name: "local-check.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(fixture)) });
  await page.getByRole("link", { name: "Practise", exact: true }).click();
  let localCommits = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/action") && request.postDataJSON()?.action === "practice.local") localCommits++;
  });
  const field = page.getByRole("textbox", { name: "Japanese translation" });
  await field.fill("毎日、日本語を学んでいます。");
  await field.press("Enter");
  await expect(page.locator(".verdict strong")).toHaveText("Correct", { timeout: 120_000 });
  await page.reload();
  await expect(page.getByRole("heading", { name: "I drink water." })).toBeVisible();
  await field.fill("みずをのむ");
  await field.press("Enter");
  await expect(page.locator(".verdict strong")).toHaveText("Try again", { timeout: 120_000 });
  await expect(page.locator(".feedback-list")).toContainText("Correction");
  await page.getByRole("button", { name: "Retry", exact: false }).click();
  await expect(field).toHaveValue("");
  await field.fill("水を飲みます。");
  await field.press("Enter");
  await expect(page.locator(".verdict strong")).toHaveText("Correct");
  if (localCommits !== 2) throw new Error("The two unlisted submissions should be the only local model commits.");
  console.log(JSON.stringify({ sameDeviceConsent:true, unlistedSynonym:true, reloadResumed:true,
    conventionalWritingRetry:true, exactMatchSkippedModel:true, externalRequests:external }));
  await page.getByRole("link", {name:"Decks",exact:true}).click();
  await page.getByRole("link", {name:"Generate deck",exact:true}).click();
  await page.getByLabel("Topic").fill("Simple statements about writing with a pen");
  await page.locator('input[type="number"]').fill("1");
  await page.getByLabel("Generator model").selectOption("local");
  await page.getByRole("button", {name:"Generate deck",exact:true}).click();
  await Promise.race([
    page.getByRole("link", {name:"Download JSON",exact:true}).waitFor({timeout:180_000}),
    page.locator("form [role='alert']").waitFor({timeout:180_000}),
  ]);
  const download = page.getByRole("link", {name:"Download JSON",exact:true});
  if (await download.count()) {
    const exported = await (await page.request.get(new URL(await download.getAttribute("href"),origin).href)).json();
    if (exported.cards.length !== 1) throw new Error("Generator did not honor the requested count.");
    console.log(JSON.stringify({ localDeckImported:true, generatedCard:exported.cards[0] }));
  } else {
    console.log(JSON.stringify({ localDeckImported:false, error:await page.locator("form [role='alert']").innerText() }));
  }
  const weak = await browser.newPage();
  await weak.addInitScript(() => Object.defineProperty(navigator, "gpu", { value: undefined }));
  await weak.goto(origin + "/settings#local-model");
  await expect(weak.locator("#local-model .device-state")).toContainText("Installed and available", {timeout:30_000});
  await expect(weak.getByText(/Local AI can use the CPU/)).toBeVisible();
  await weak.close();
  console.log(JSON.stringify({ simulatedWeakDeviceMessage: true }));
  if (values.remove) {
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(section.locator(".device-state")).toContainText("Installed and available");
    // Release live worker handles. Temporarily move the real OPFS file out of its expected path.
    await page.goto(origin + "/icon.svg");
    const originalKey = await page.evaluate(async () => {
      const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("cache");
      for await (const [key, handle] of directory.entries()) {
        if (key.endsWith("Qwen3-4B-Instruct-2507-Q5_K_M.gguf") && (await handle.getFile()).size === 2889514080) {
          await handle.move("kotoba-eviction-fixture");
          return key;
        }
      }
      throw new Error("Could not locate the verified disposable fixture.");
    });
    await page.goto(origin + "/settings#local-model");
    await page.getByRole("button", { name: "Ignore", exact: true }).click();
    await page.reload();
    await expect(section.locator(".device-state")).toContainText("missing");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await page.goto(origin + "/icon.svg");
    await page.evaluate(async (originalKey) => {
      const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("cache");
      const handle = await directory.getFileHandle("kotoba-eviction-fixture");
      await handle.move(originalKey);
      // Losing verification still requires explicit repair, and the restored bytes avoid a second transfer.
      localStorage.removeItem("kotoba:model:verified");
      for (const key of Object.keys(sessionStorage)) if (key.startsWith("kotoba:model:ignore:")) sessionStorage.removeItem(key);
    }, originalKey);
    await page.goto(origin + "/settings#local-model");
    await page.getByRole("button", { name: "Download again", exact: true }).click();
    await expect(section.locator(".device-state")).toContainText("Installed and available", { timeout: 120_000 });
    await section.getByRole("button", { name: "Remove downloaded model", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove model" }).click();
    await expect(section.locator(".device-state")).toContainText("Ready to download", { timeout: 30_000 });
    await page.reload();
    await expect(section.locator(".device-state")).toContainText("Ready to download");
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    const physicallyRemoved = await page.evaluate(async (key) => {
      const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("cache");
      try { await directory.getFileHandle(key); return false; } catch (error) { return error.name === "NotFoundError"; }
    }, originalKey);
    if (!physicallyRemoved) throw new Error("Remove downloaded model left the weight file on disk.");
    console.log(JSON.stringify({ realFileMissing:true, ignoreSuppressed:true, confirmedRepair:true, sharedRemoval:true, externalRequests:external }));
  }
  if (external) throw new Error("A request left the site during the local flow.");
} finally {
  await browser.close();
}
