import { expect, test, type Page } from "@playwright/test";
import starter from "../../src/content/everyday-japanese.json";
import { join, signIn } from "./accounts";
import { origin } from "./environment";

const field = (page: Page) => page.getByRole("textbox", { name: "Japanese translation" });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const nextResult = (page: Page) => page.locator(".graded-actions").getByRole("button", { name: "Next sentence" });

async function expectPrompt(page: Page, index: number, { draft = "", focused = true } = {}) {
  const card = starter.cards[index];
  await expect(page.getByRole("heading", { level: 1, name: card.english })).toBeVisible();
  await expect(field(page)).toBeEditable();
  if (focused) await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue(draft);
  await expect(page.getByRole("heading", { name: "Accepted answers" })).toHaveCount(0);
  await expect(page.getByText(card.answers[0].text, { exact: true })).toHaveCount(0);
}

async function expectStaticResult(page: Page, index: number, original: string, correct: boolean, finish = false) {
  const card = starter.cards[index];
  await expect(page.getByRole("heading", { level: 1, name: card.english })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: correct ? /^True$/ : /^False$/ })).toBeVisible();
  expect(await page.locator(".original-answer").textContent()).toBe(original);
  await expect(page.getByRole("heading", { name: "Accepted answers" })).toHaveCount(0);
  if (!correct) await expect(page.getByText(card.answers[0].text, { exact: true })).toHaveCount(0);
  if (correct) {
    const action = finish ? button(page, "Finish") : nextResult(page);
    await expect(action).toBeFocused();
    await expect(action).toHaveAttribute("aria-keyshortcuts", "Enter");
  } else {
    await expect(button(page, "Retry")).toBeFocused();
  }
}

test("the native sign-in form works before client-side code loads", async ({ page, browser }) => {
  const account = await join(page);
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const native = await context.newPage();
    await signIn(native, account);
    await expect(native).toHaveURL(origin + "/");
  } finally {
    await context.close();
  }
});

test("the localhost alias accepts only same-origin actions", async ({ page }) => {
  const account = await join(page);
  const alias = new URL(origin);
  alias.hostname = "localhost";
  await signIn(page, account, alias.origin);
  const endpoint = new URL("/api/action", alias).href;
  const data = { action: "preferences", data: { theme: "dark" } };
  for (const wrongOrigin of [origin, "http://localhost:3211", "https://localhost:3210", "https://other.example"]) {
    const blocked = await page.request.post(endpoint, { headers: { origin: wrongOrigin }, data });
    expect(blocked.status()).toBe(403);
  }
  expect((await page.request.post(endpoint, { data })).status()).toBe(403);
  const saved = await page.request.post(endpoint, { headers: { origin: alias.origin }, data });
  expect(saved.ok()).toBe(true);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("Japanese IME, held Enter, cross-device resume and the ten-card 60% original pass", async ({
  page,
  browser,
}, info) => {
  const external = new Set<string>();
  let submitted = 0;
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.protocol.startsWith("http") && url.origin !== origin) external.add(url.origin);
    if (url.pathname === "/api/action" && request.postDataJSON()?.action === "practice.submit") submitted++;
  });
  await page.goto(origin);
  await expect(page.getByRole("heading", { name: "Welcome back." })).toBeVisible();
  await page.locator(".print img").evaluate((image: HTMLImageElement) => image.decode());
  await page.screenshot({ path: info.outputPath("desktop-sign-in.png") });
  const account = await join(page);
  await page.getByRole("img", { name: "Mount Fuji reflected in a lake at dawn" }).evaluate((image: HTMLImageElement) => image.decode());
  await page.screenshot({ path: info.outputPath("desktop-overview.png"), fullPage: true });
  await page.getByRole("link", { name: "Start practice" }).click();
  await expectPrompt(page, 0);
  const centerError = await page.evaluate(() => {
    const english = document.querySelector(".exercise h1")!.getBoundingClientRect();
    const answer = document.querySelector("#translation")!.getBoundingClientRect();
    const top = document.querySelector(".practice-top")!.getBoundingClientRect().bottom;
    return Math.abs((english.bottom + answer.top) / 2 - (top + window.innerHeight) / 2);
  });
  expect(centerError).toBeLessThanOrEqual(3);
  await page.screenshot({ path: info.outputPath("desktop-practice.png") });
  await expect(button(page, "Submit")).toBeDisabled();
  await page.keyboard.press("Enter");
  await expectPrompt(page, 0);

  // Drive Blink's composition and commit paths, including a kanji candidate and
  // the IME keycode. The rest of the answer is entered after composition ends.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "まいあさ", selectionStart: 4, selectionEnd: 4 });
  await expect(field(page)).toHaveValue("まいあさ");
  await cdp.send("Input.imeSetComposition", { text: "毎朝", selectionStart: 2, selectionEnd: 2 });
  await cdp.send("Input.dispatchKeyEvent", {
    type: "rawKeyDown",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 229,
  });
  await cdp.send("Input.insertText", { text: "毎朝" });
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
  });
  await expect(field(page)).toHaveValue("毎朝");
  expect(submitted).toBe(0);
  await cdp.detach();
  await page.keyboard.insertText("、水を飲みます。");
  const original = starter.cards[0].answers[0].text;
  await expect(field(page)).toHaveValue(original);

  // Hold a real, persisted grading response in transit. No verdict is mocked.
  let committed = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/action", async (route) => {
    if (route.request().postDataJSON()?.action !== "practice.submit" || committed) return route.continue();
    const response = await route.fetch();
    committed = true;
    await gate;
    await route.fulfill({ response });
  });
  try {
    // Allow the short browser IME commit window before a separate, deliberate Enter.
    await page.waitForTimeout(60);
    await page.keyboard.down("Enter");
    await expect.poll(() => committed).toBe(true);
    await expect(field(page)).toHaveValue(original);
    await expect(button(page, "Grading…")).toBeDisabled();
    await page.keyboard.down("Enter");
    release();
    await expectStaticResult(page, 0, original, true);
    await page.keyboard.down("Enter");
    await expect(page.getByRole("status").filter({ hasText: /^True$/ })).toBeVisible();
    expect(submitted).toBe(1);
    await page.keyboard.up("Enter");
  } finally {
    release();
  }
  await page.unroute("**/api/action");

  const secondDevice = await browser.newContext({ baseURL: origin, timezoneId: "America/Los_Angeles" });
  try {
    const remote = await secondDevice.newPage();
    await signIn(remote, account);
    await remote.getByRole("link", { name: "Continue practice" }).click();
    await expectPrompt(remote, 1);
  } finally {
    await secondDevice.close();
  }
  await page.reload();
  await expectPrompt(page, 1);

  // Miss four cards once, then finish them; all six others pass at the first attempt.
  for (let index = 1; index < starter.cards.length; index++) {
    await expectPrompt(page, index);
    if (index <= 4) {
      const miss = "みずをのむ";
      await field(page).fill(miss);
      if (index === 1) await button(page, "Submit").dblclick();
      else await page.keyboard.press("Enter");
      await expectStaticResult(page, index, miss, false);
      if (index === 1) expect(submitted).toBe(2);
      if (index % 2) await button(page, "Retry").click();
      else await page.keyboard.press("Enter");
      await expectPrompt(page, index);
    }
    const answer = starter.cards[index].answers[0].text;
    await field(page).fill(answer);
    await button(page, "Submit").click();
    await expectStaticResult(page, index, answer, true, index === starter.cards.length - 1);
    if (index % 2) await page.keyboard.press("Enter");
    else await nextResult(page).click();
    if (index === 1) {
      await expectPrompt(page, 2);
      await page.reload();
    }
  }
  await expect(page.getByRole("heading", { name: "Deck complete" })).toBeVisible();
  await button(page, "Review missed sentences").click();
  await expectPrompt(page, 1);
  await expect(button(page, "Previous sentence")).toBeDisabled();
  await button(page, "Next sentence").click();
  await expectPrompt(page, 2, { focused: false });
  await button(page, "Previous sentence").click();
  await field(page).focus();
  for (const index of [1, 2, 3, 4]) {
    await expectPrompt(page, index);
    const answer = starter.cards[index].answers[0].text;
    await field(page).fill(answer);
    await button(page, "Submit").click();
    await expectStaticResult(page, index, answer, true, index === 4);
    await page.keyboard.press("Enter");
  }
  await expect(page.getByRole("heading", { name: "Review complete" })).toBeVisible();
  await page.getByRole("link", { name: "View progress" }).click();
  await expect(page.getByText("10 / 10", { exact: true })).toBeVisible();
  await expect(page.getByText("60%", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: /ending at 10/ })).toBeVisible();
  await expect(page.locator(".axis span")).toHaveCount(4);
  expect(submitted).toBe(18);
  expect([...external]).toEqual([]);
});

test("a stale tab keeps its answer and cannot grade the next card", async ({ page, context }) => {
  await join(page);
  await page.getByRole("link", { name: "Start practice" }).click();
  await expectPrompt(page, 0);
  const second = await context.newPage();
  await second.goto(page.url());
  await expectPrompt(second, 0);
  const correct = starter.cards[0].answers[0].text;
  const otherAnswer = starter.cards[0].answers[3].text;
  await field(page).fill(correct);
  await field(second).fill(otherAnswer);
  await button(page, "Submit").click();
  await expectStaticResult(page, 0, correct, true);
  await button(second, "Submit").click();
  await expect(second.getByRole("main").getByRole("alert")).toContainText(/changed|already graded/i);
  await expect(field(second)).toHaveValue(otherAnswer);
  await button(second, "Reload sentence").click();
  await expectPrompt(second, 1);
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Progress" })
    .click();
  await expect(page.getByText("1 / 10", { exact: true })).toBeVisible();
  await expect(page.getByText("100%", { exact: true })).toBeVisible();
});

test("header arrows browse graded and ungraded sentences and keep drafts", async ({ page }, info) => {
  await join(page);
  const deck = { ...starter, name: "Sentence navigation", cards: starter.cards.slice(0, 3) };
  const imported = await page.request.post("/api/action", {
    headers: { origin },
    data: { action: "deck.import", data: { deck } },
  });
  expect(imported.ok()).toBe(true);
  await page.getByRole("button", { name: "Toggle light or dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.goto(`/practice/${(await imported.json()).id}`);
  const header = page.locator(".practice-top");
  const previous = button(page, "Previous sentence");
  const next = header.getByRole("button", { name: "Next sentence" });
  const wrong = "わかりません。";

  await expectPrompt(page, 0);
  await expect(header.getByRole("link", { name: "Overview" })).toHaveCount(0);
  await expect(previous).toBeDisabled();
  await field(page).fill("最初の下書き");
  await next.click();
  await expectPrompt(page, 1, { focused: false });
  await expect(next).toBeFocused();
  await field(page).fill("二番目の下書き");
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 });
    const bar = (await header.boundingBox())!;
    const left = (await previous.boundingBox())!;
    const right = (await next.boundingBox())!;
    expect(left.y).toBe(right.y);
    expect(left.x).toBeCloseTo(bar.x, 0);
    expect(right.x - left.x - left.width).toBeCloseTo(4, 0);
    await page.screenshot({ path: info.outputPath(`sentence-navigation-${width}.png`) });
  }
  await next.click();
  await expectPrompt(page, 2, { focused: false });
  await expect(next).toBeDisabled();
  await previous.click();
  await expectPrompt(page, 1, { focused: false, draft: "二番目の下書き" });
  await expect(header).toContainText("2 / 3");
  await previous.click();
  await expectPrompt(page, 0, { focused: false, draft: "最初の下書き" });

  await field(page).fill(wrong);
  await button(page, "Submit").click();
  await expectStaticResult(page, 0, wrong, false);
  await expect(previous).toBeDisabled();
  await expect(page.locator(".exercise").getByRole("group", { name: "Sentence navigation" })).toHaveCount(0);
  await next.click();
  await expectPrompt(page, 1, { focused: false, draft: "二番目の下書き" });

  const correct = deck.cards[1].answers[0].text;
  await field(page).fill(correct);
  await button(page, "Submit").click();
  await expectStaticResult(page, 1, correct, true);
  await next.click();
  await expectPrompt(page, 2, { focused: false });
  await field(page).fill(deck.cards[2].answers[0].text);
  await button(page, "Submit").click();
  await expectStaticResult(page, 2, deck.cards[2].answers[0].text, true);
  await expect(next).toBeDisabled();
  await previous.click();
  await expectPrompt(page, 1, { focused: false });
  await previous.click();
  await expectPrompt(page, 0, { focused: false });
  await field(page).fill(deck.cards[0].answers[0].text);
  await button(page, "Submit").click();
  await button(page, "Finish").click();
  await expect(page.getByRole("heading", { name: "Deck complete" })).toBeVisible();
  await expect(next).toBeDisabled();
  await previous.click();
  await expectPrompt(page, 2, { focused: false });
});

test("grading unavailable keeps the draft and allows an explicit switch to No AI", async ({ page }) => {
  await join(page);
  const connection = await page.request.post(origin + "/api/action", {
    headers: { origin },
    data: { action: "provider.add", data: { kind: "openai", name: "Limited", key: "fixture-primary-key" } },
  });
  expect(connection.ok()).toBe(true);
  const mode = await page.request.post(origin + "/api/action", {
    headers: { origin }, data: { action: "preferences", data: { mode: "external" } },
  });
  expect(mode.ok()).toBe(true);
  await page.getByRole("link", { name: "Start practice" }).click();
  await expectPrompt(page, 0);
  const answer = "水を飲んでいます。";
  await field(page).fill(answer);
  await button(page, "Submit").click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await expect(field(page)).toHaveValue(answer);
  await button(page, "Switch to No AI").click();
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue(answer);
  await button(page, "Submit").click();
  await expectStaticResult(page, 0, answer, false);
});
