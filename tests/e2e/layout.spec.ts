import { expect, test, type Page } from "@playwright/test";
import { join } from "./accounts";

async function fitsViewport(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth),
  );
}

test("dark narrow-screen controls and feedback reflow when the usable viewport shrinks", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await join(page);
  await page.getByRole("button", { name: "Toggle light or dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(25, 25, 29)");
  await expect(page.getByRole("banner")).toHaveCSS("background-color", "rgb(32, 32, 36)");
  await expect(page.locator(".feature").filter({ has: page.getByRole("heading", { name: "Everyday Japanese" }) }))
    .toHaveCSS("background-color", "rgb(32, 32, 36)");
  await expect(page.getByRole("region", { name: "Conversation" })).toHaveCSS("background-color", "rgb(32, 32, 36)");
  await fitsViewport(page);
  await page.screenshot({ path: info.outputPath("narrow-overview.png"), fullPage: true });
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("link", { name: "Settings" }).click();
  const grading = page.locator("#grading").getByRole("button");
  await expect(grading).toHaveText([/No AI/, /External AI/]);
  await expect(page.getByRole("heading", { name: "Deck management" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Create deck" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Import JSON" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Generate deck" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Grading instructions" })).toBeVisible();
  await expect(page.locator("#teaching textarea")).toHaveCount(0);
  await page.getByText("External grading output contract", { exact: true }).click();
  await expect(page.getByText(/Grade an English-to-Japanese translation\./)).toBeVisible();
  await expect(page.getByText(/one optional register tip/)).toBeVisible();
  await fitsViewport(page);
  await nav.getByRole("link", { name: "Decks" }).click();
  await expect(page.getByRole("button", { name: "Import JSON" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Generate deck" })).toBeVisible();
  await page.getByRole("link", { name: "Create deck" }).click();
  const english =
    "Every Wednesday after school, my older sister and I read Japanese books together in a quiet room at the library.";
  const japanese = "毎週水曜日の放課後、姉と私は図書館の静かな部屋で一緒に日本語の本を読みます。";
  await page.getByLabel("Deck name").fill("At the library");
  await page.getByLabel("Description").fill("A weekly reading habit.");
  await page.getByLabel("English sentence").fill(english);
  await page.getByLabel("Japanese answer 1").fill(japanese);
  await fitsViewport(page);
  await page.getByRole("button", { name: "Save deck" }).click();
  await page.getByRole("link", { name: "Practice", exact: true }).click();
  const input = page.getByRole("textbox", { name: "Japanese translation" });
  await expect(input).toBeFocused();
  await page.screenshot({ path: info.outputPath("narrow-practice.png") });
  // Simulate the smaller content viewport an on-screen keyboard leaves available.
  await page.setViewportSize({ width: 320, height: 350 });
  const wrong = "毎週月曜日の放課後、姉と私は図書館の静かな部屋で一緒に日本語の本を読みます。";
  await input.fill(wrong);
  await fitsViewport(page);
  await page.getByRole("button", { name: "Submit" }).click();
  await expect(page.getByRole("heading", { name: english })).toBeVisible();
  await expect(page.locator(".original-answer")).toHaveText(wrong);
  await expect(page.getByRole("status").filter({ hasText: /^False$/ })).toBeVisible();
  await expect(page.getByText(japanese, { exact: true })).toHaveCount(0);
  await fitsViewport(page);
  await page.screenshot({ path: info.outputPath("narrow-result.png"), fullPage: true });
  const retry = page.getByRole("button", { name: "Retry" });
  await retry.scrollIntoViewIfNeeded();
  await expect(retry).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Next sentence" })).toBeInViewport({ ratio: 1 });
  await retry.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await expect(page.getByRole("heading", { name: "Accepted answers" })).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 740 });
  await nav.getByRole("link", { name: "Progress" }).click();
  await expect(page.getByText("First-try accuracy", { exact: true })).toBeVisible();
  await fitsViewport(page);
});
