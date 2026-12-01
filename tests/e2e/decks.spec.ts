import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import starter from "../../src/content/everyday-japanese.json";
import { validateDeck, type Deck } from "../../src/content";
import { join, signIn } from "./accounts";
import { database, origin } from "./environment";

async function openImport(page: Page) {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Decks" })
    .click();
  await page.getByRole("button", { name: "Import JSON" }).click();
  return page.getByLabel("Deck v1 JSON file");
}

async function upload(page: Page, deck: Deck) {
  const file = await openImport(page);
  await file.setInputFiles({
    name: "practice.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(deck)),
  });
  await expect(page.getByLabel("Deck name")).toHaveValue(deck.name);
}

async function removeDeck(page: Page) {
  await page.getByRole("button", { name: "Delete deck", exact: true }).click();
  const decision = page.getByRole("alertdialog", { name: "Delete this deck?" });
  await expect(decision).toBeVisible();
  await decision.getByRole("button", { name: "Delete deck" }).click();
  await expect(page.getByRole("heading", { name: "Your decks" })).toBeVisible();
}

test("import validation, editor order, durable card identities and independent UTF-8 round trips", async ({
  page,
}) => {
  await join(page);
  const file = await openImport(page);
  const invalid = (body: string) =>
    file.setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from(body) });
  await invalid("{");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(/invalid JSON/i);
  await invalid(JSON.stringify({ ...starter, schemaVersion: 2 }));
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(/schemaVersion.*1/i);
  await expect(page.getByText("1 deck in your library")).toBeVisible();
  const deck = validateDeck({
    schemaVersion: 1,
    difficulty: "N5",
    name: "Study notebook",
    description: "Books and school.",
    cards: [
      { english: starter.cards[1].english, answers: [starter.cards[1].answers[0]] },
      { english: starter.cards[3].english, answers: [starter.cards[3].answers[0]] },
    ],
  });
  await file.setInputFiles({
    name: "study.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(deck)),
  });
  await expect(page.getByLabel("Deck name")).toHaveValue("Study notebook");
  const firstEditor = page.url();
  await page.getByRole("link", { name: "Practice", exact: true }).click();
  const translation = page.getByRole("textbox", { name: "Japanese translation" });
  await expect(page.getByRole("heading", { name: deck.cards[0].english })).toBeVisible();
  await translation.fill(deck.cards[0].answers[0].text);
  await page.getByRole("button", { name: "Submit" }).click();
  await expect(page.getByText("True", { exact: true })).toBeVisible();
  await page.goto(firstEditor);

  await page.getByLabel("Deck name").fill("School notebook");
  await page.getByLabel("Description").fill("School and daily routines.");
  await page.getByLabel("Difficulty").selectOption("N4");
  await page.getByRole("button", { name: "Move sentence down" }).click();
  await page.getByRole("button", { name: "Add answer" }).click();
  await page.getByLabel("Japanese answer 2").fill("これは私の本。");
  await page.getByLabel("Register").nth(1).selectOption("plain");
  await page
    .getByLabel(/Tip.*optional/)
    .nth(1)
    .fill("本です is the polite ending.");
  await page.getByRole("button", { name: "Move answer 2 up" }).click();
  // A temporary extra variant can be removed without disturbing the others.
  await page.getByRole("button", { name: "Add answer" }).click();
  await page.getByRole("button", { name: "Remove answer 3" }).click();
  await page.getByRole("button", { name: "Add sentence" }).click();
  await page.getByLabel("English sentence").fill("The train is coming.");
  await page.getByLabel("Japanese answer 1").fill("電車が来ます。");
  await page.getByRole("button", { name: "Save deck" }).click();
  await expect(page.getByText("Deck saved.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Deck name")).toHaveValue("School notebook");
  await expect(page.getByLabel("English sentence")).toHaveValue(deck.cards[1].english);

  const downloaded = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download JSON" }).click();
  const download = await downloaded;
  expect(download.suggestedFilename()).toBe("School-notebook.json");
  const path = await download.path();
  expect(path).toBeTruthy();
  const saved = validateDeck(JSON.parse(await readFile(path!, "utf8")));
  expect(saved.cards.map((card) => card.english)).toEqual([
    deck.cards[1].english,
    deck.cards[0].english,
    "The train is coming.",
  ]);
  expect(saved.cards[1].answers[0]).toEqual({
    text: "これは私の本。",
    register: "plain",
    tip: "本です is the polite ending.",
  });
  await page.getByRole("link", { name: "Practice", exact: true }).click();
  await expect(page.getByRole("heading", { name: deck.cards[1].english })).toBeVisible();
  await translation.fill(deck.cards[1].answers[0].text);
  await page.getByRole("button", { name: "Submit" }).click();
  await page.getByRole("status").filter({ hasText: /^True$/ }).press("Enter");
  // The completed book card kept its identity when its position and variants changed.
  await expect(page.getByRole("heading", { name: "The train is coming." })).toBeVisible();

  await upload(page, saved);
  expect(page.url()).not.toBe(firstEditor);
  await page.getByRole("link", { name: "Practice", exact: true }).click();
  await expect(page.getByRole("heading", { name: deck.cards[1].english })).toBeVisible();
  await page.getByRole("navigation").getByRole("link", { name: "Decks" }).click();
  await expect(page.getByRole("link", { name: "School notebook", exact: true })).toHaveCount(2);
  await expect(page.getByRole("progressbar", { name: "0 of 3 sentences complete" })).toBeVisible();
  await expect(page.getByRole("progressbar", { name: "2 of 3 sentences complete" })).toBeVisible();
});

test("two learners own separate starter copies, deletion and appearance preferences", async ({
  page,
  browser,
}) => {
  const account = await join(page);
  await page.getByRole("link", { name: "Everyday Japanese", exact: true }).click();
  await expect(page.getByLabel("Deck name")).toHaveValue("Everyday Japanese");
  const ownerEditor = page.url();
  const exportURL = await page.getByRole("link", { name: "Download JSON" }).getAttribute("href");
  await page.getByLabel("Deck name").fill("Only mine");
  await page.getByRole("button", { name: "Save deck" }).click();
  await expect(page.getByText("Deck saved.", { exact: true })).toBeVisible();

  const second = await browser.newContext({ baseURL: origin });
  try {
    const other = await second.newPage();
    await join(other);
    await expect(other.getByRole("link", { name: "Everyday Japanese", exact: true })).toHaveCount(1);
    await expect(other.getByRole("link", { name: "Only mine", exact: true })).toHaveCount(0);
    const res = await second.request.get(new URL(exportURL!, origin).href);
    expect(res.status()).toBe(404);
    expect(await res.text()).not.toContain("Only mine");
    await other.goto(ownerEditor);
    await expect(other.getByRole("heading", { name: "Page unavailable" })).toBeVisible();
    await other.goto(origin);
    await other.getByRole("link", { name: "Start practice" }).click();
    await expect(other.getByRole("heading", { name: starter.cards[0].english })).toBeVisible();
    await page.getByRole("button", { name: "Toggle light or dark theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await other.reload();
    await expect(other.locator("html")).toHaveAttribute("data-theme", "light");

    await page.goto(ownerEditor);

    await page.getByRole("button", { name: "Delete deck" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByLabel("Deck name")).toHaveValue("Only mine");
    await removeDeck(page);
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
    await signIn(page, account);
    await expect(page.getByRole("heading", { name: "Your deck shelf is empty" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("link", { name: "Manage decks" }).click();
    await expect(page.getByRole("button", { name: "Import JSON" })).toBeVisible();
    await page.getByRole("link", { name: "Generate deck" }).click();
    await expect(page).toHaveURL(/\/decks\/generate$/);
    await expect(page.getByRole("button", { name: "Generate deck" })).toBeDisabled();
    await page.getByRole("navigation").getByRole("link", { name: "Decks" }).click();
    await page.getByRole("link", { name: "Create deck" }).click();
    await page.getByLabel("Deck name").fill("Fresh start");
    await page.getByLabel("Description").fill("One daily sentence.");
    await page.getByLabel("English sentence").fill("Thank you very much.");
    await page.getByLabel("Japanese answer 1").fill("ありがとうございます。");
    await page.getByRole("button", { name: "Save deck" }).click();
    await expect(page.getByRole("link", { name: "Download JSON" })).toBeVisible();
    await other.getByRole("navigation").getByRole("link", { name: "Decks" }).click();
    await expect(other.getByRole("link", { name: "Everyday Japanese", exact: true })).toHaveCount(1);
    await expect(other.getByRole("link", { name: "Fresh start", exact: true })).toHaveCount(0);
  } finally {
    await second.close();
  }
});

test("generation in No AI mode assembles batches, rejects an invalid count and opens the imported deck", async ({
  page,
}) => {
  const { username } = await join(page);
  const sqlite = new Database(database);
  const owner = sqlite.prepare("SELECT id FROM users WHERE username=?").get(username) as { id: string };
  const choice = { id: "gpt-fixture", label: "Model fixture", format: "native" };
  sqlite
    .prepare(
      `INSERT INTO provider_connections (id,user_id,kind,name,model,models,position,secret)
    VALUES (?,?,'openai','Test connection',?,?,0,'')`,
    )
    .run(randomUUID(), owner.id, choice.id, JSON.stringify([choice]));
  sqlite.close();

  const example = validateDeck({ ...starter, name: "Generated test deck", cards: starter.cards.slice(0, 5) });
  let complete = false;
  const batchSizes: number[] = [];
  await page.route("**/api/action", async (route) => {
    const { action, data } = route.request().postDataJSON() as {
      action: string;
      data: { count: number; previous: string[] };
    };
    if (action !== "generate.batch") return route.continue();
    batchSizes.push(data.count);
    const start = data.previous.length;
    return route.fulfill({
      json: {
        deck: { ...example, cards: example.cards.slice(start, start + data.count - (complete ? 0 : 1)) },
      },
    });
  });
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Decks" })
    .click();
  await page.getByRole("link", { name: "Generate deck" }).click();
  await expect(page.getByRole("combobox")).toHaveCount(1);
  await expect(page.getByRole("combobox", { name: "Difficulty" })).toBeVisible();
  await page.getByLabel("Topic").fill("Daily activities");
  await page.getByLabel("Sentence count").fill("5");
  await page.getByRole("button", { name: "Generate deck" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Decks" })
    .click();
  await expect(page.getByText("1 deck in your library")).toBeVisible();

  complete = true;
  batchSizes.length = 0;
  await page.getByRole("link", { name: "Generate deck" }).click();
  await page.getByLabel("Topic").fill("Daily activities");
  await page.getByLabel("Sentence count").fill("5");
  await page.getByRole("button", { name: "Generate deck" }).click();
  await expect(page.getByLabel("Deck name")).toHaveValue(example.name);
  await expect(page.getByLabel("English sentence")).toHaveValue(example.cards[0].english);
  expect(batchSizes).toEqual([4, 1]);
  await page.getByRole("link", { name: "Practice", exact: true }).click();
  await expect(page.getByRole("heading", { name: example.cards[0].english })).toBeVisible();
  await page.getByRole("textbox", { name: "Japanese translation" }).fill(example.cards[0].answers[0].text);
  await page.getByRole("button", { name: "Submit" }).click();
  await expect(page.getByText("True", { exact: true })).toBeVisible();
});

test("generation and review use the saved grading connection and model", async ({ page }) => {
  await join(page);
  async function action(action: string, data: object) {
    const response = await page.request.post("/api/action", { headers: { origin }, data: { action, data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }

  const { connections: [first] } = await action("provider.add", {
    kind: "openai", name: "First connection", key: "fixture-primary-key", model: "gpt-fixture-mini",
  });
  const { connections: [, preferred] } = await action("provider.add", {
    kind: "openai", name: "Preferred connection", key: "fixture-metered-key", model: "gpt-fixture-mini",
  });
  await action("provider.update", { id: preferred.id, model: "gpt-4.1" });
  await action("preferences", { selectedConnection: preferred.id });

  const result = await action("generate.batch", {
    topic: "Daily activities", difficulty: "N5", count: 1, previous: [],
    connectionId: first.id, model: first.model,
  });
  expect(result).toEqual({
    deck: { ...starter, name: "Grading model fixture", cards: starter.cards.slice(0, 1) },
  });
});
