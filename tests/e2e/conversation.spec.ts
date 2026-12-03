import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { join } from "./accounts";
import { origin } from "./environment";

test("typed conversations resume with their level and block replies until a correction is accepted", async ({ page, browser }, info) => {
  await join(page);
  const card = page.locator(".feature + .conversation-feature");
  await expect(card.getByRole("heading", { name: "Conversation" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Speak" })).toBeDisabled();
  await card.getByRole("link", { name: "Type", exact: true }).click();
  await expect(page.getByRole("button", { name: /Continue chat/ })).toBeDisabled();
  await page.getByRole("link", { name: "Connect AI" }).click();
  const add = page.locator("#connections form").filter({ has: page.getByRole("button", { name: "Verify and save" }) });
  await add.getByLabel("Connection name").fill("Conversation test key");
  await add.getByLabel("API key").fill("fixture-metered-key");
  await add.getByRole("button", { name: "Verify and save" }).click();
  await expect(page.locator("#connections").getByText("Conversation test key", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^No AI/ })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: "Overview" }).click();
  await card.getByRole("link", { name: "Type", exact: true }).click();
  await page.getByRole("link", { name: /^New conversation/ }).click();
  await expect(page.getByRole("radio", { name: "AI starts" })).toBeChecked();
  await expect(page.getByLabel("Difficulty")).toHaveValue("N5");
  await expect(page.getByLabel("Difficulty").getByRole("option")).toHaveText(["N5", "N4", "N3", "N2", "N1"]);
  await page.getByLabel("Topic").fill("Talking about tea");
  await page.getByLabel("Difficulty").selectOption("N4");
  await page.getByRole("button", { name: "Start conversation" }).click();
  await expect(page.getByText("AI is typing", { exact: true })).toBeVisible();
  const messages = page.getByRole("log", { name: "Messages" });
  const ai = messages.locator('[data-speaker="AI"]');
  await expect(ai).toContainText("こんにちは。お茶は好きですか。");
  await expect(ai).toHaveCSS("animation-name", "chat-reveal");
  const savedUrl = page.url();
  const savedId = new URL(savedUrl).pathname.split("/").at(-1);

  const composer = page.getByRole("textbox", { name: "Your message" });
  await expect(composer).toHaveCSS("border-bottom-width", "3px");
  await composer.fill("毎朝に、水に飲む。");
  await composer.press("Enter");
  await expect(page.getByText("Try again", { exact: true })).toBeVisible();
  await expect(messages.locator(".anchor")).toHaveText(["に1", "に2"]);
  await expect(ai).toHaveCount(1);

  await page.getByRole("link", { name: "All conversations" }).click();
  const resume = page.getByRole("link", { name: /^Continue chat/ });
  await expect(resume).toContainText("Talking about tea · N4");
  await resume.click();
  await expect(page).toHaveURL(savedUrl);
  await expect(page.locator(".chat-bar .level")).toContainText("N4");
  await expect(page.getByRole("list", { name: "Feedback" }).getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(composer).toHaveValue("毎朝に、水に飲む。");
  await expect(composer).toBeFocused();
  await composer.fill("毎朝、水を飲みます。");
  await page.getByRole("button", { name: "Resend" }).click();
  await expect(ai).toHaveCount(2);
  await expect(ai.last()).toContainText("そうですか。朝はお茶も飲みますか。");
  await page.reload();
  await expect(ai).toHaveCount(2);
  await expect(messages.getByText("毎朝、水を飲みます。", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("conversation.png") });

  await page.setViewportSize({ width: 390, height: 600 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("link", { name: "All conversations" }).click();
  await page.getByRole("link", { name: /^New conversation/ }).click();
  await page.getByLabel("Topic").fill("京都の雨");
  await page.getByLabel("Difficulty").selectOption("N1");
  await page.getByRole("radio", { name: "I start", exact: true }).check();
  await page.getByRole("button", { name: "Start conversation" }).click();
  await expect(page.getByText("Send the first message to get started.")).toBeVisible();
  await expect(ai).toHaveCount(0);
  await composer.fill("こんにちは。京都へ行きました。");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(ai).toContainText("しとしと降る雨も、京都の街並みにはよく似合いますね。");
  await expect(ai).toHaveCSS("animation-name", "none");
  await expect(composer).toBeInViewport();
  await page.screenshot({ path: info.outputPath("conversation-narrow.png") });
  await page.getByRole("link", { name: "All conversations" }).click();
  await expect(resume).toContainText("京都の雨 · N1");
  await expect(page.getByRole("link", { name: /Talking about tea/ })).toHaveAttribute("href", `/conversation/${savedId}`);

  const otherAccount = await browser.newContext();
  try {
    const other = await otherAccount.newPage();
    await join(other);
    await other.goto(savedUrl);
    await expect(other.getByRole("heading", { name: "Page unavailable" })).toBeVisible();
    const forbidden = await other.request.post(`${origin}/api/action`, {
      headers: { Origin: origin },
      data: { action: "conversation.turn", data: { conversationId: savedId, id: randomUUID(), revision: 3, message: "こんにちは。" } },
    });
    expect(forbidden.status()).toBe(404);
  } finally {
    await otherAccount.close();
  }
});
