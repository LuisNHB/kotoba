import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { join } from "./accounts";
import { origin } from "./environment";

test("typed conversations resume with their level and block replies until a correction is accepted", async ({ page, browser }, info) => {
  await join(page);
  const card = page.locator(".feature + .conversation-feature");
  await expect(card.getByRole("heading", { name: "Conversation" })).toBeVisible();
  await expect(card.getByRole("link", { name: "Speak" })).toHaveAttribute("href", "/conversation?mode=speak");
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

test("Speak records an editable transcript and streams a saved reply", async ({ page }) => {
  await page.addInitScript(() => {
    // Supply a local audio track while exercising Chromium's real MediaRecorder.
    navigator.mediaDevices.getUserMedia = async () => {
      const audio = new AudioContext();
      const source = audio.createOscillator();
      const output = audio.createMediaStreamDestination();
      source.connect(output);
      source.start();
      const track = output.stream.getAudioTracks()[0];
      const stop = track.stop.bind(track);
      track.stop = () => { stop(); void audio.close(); };
      await audio.resume();
      return output.stream;
    };
  });
  await join(page);
  const card = page.locator(".conversation-feature");
  await card.getByRole("link", { name: "Speak" }).click();
  await expect(page.getByRole("heading", { name: "Speak", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Enable a Gemini API connection" }).click();
  const connections = page.locator("#connections");
  const add = connections.locator("form").filter({ has: page.getByRole("button", { name: "Verify and save" }) });
  await add.getByLabel("Connection name").fill("Voice test text");
  await add.getByLabel("API key").fill("fixture-metered-key");
  await add.getByRole("button", { name: "Verify and save" }).click();
  await expect(connections.getByText("Voice test text", { exact: true })).toBeVisible();
  await add.getByLabel("Provider").selectOption("google");
  await add.getByLabel("Connection name").fill("Gemini voice");
  await add.getByLabel("API key").fill("fixture-gemini-key");
  await add.getByRole("button", { name: "Verify and save" }).click();
  await expect(connections.getByText("Gemini voice", { exact: true })).toBeVisible();

  await page.goto("/conversation/new?mode=speak");
  await page.getByLabel("Topic").fill("Ordering at a café");
  await page.getByLabel("Difficulty").selectOption("N4");
  await page.getByRole("radio", { name: "I start", exact: true }).check();
  await page.getByRole("button", { name: "Start conversation" }).click();
  await page.getByRole("button", { name: "Record", exact: true }).click();
  await page.getByRole("button", { name: "Stop recording" }).click();
  const draft = page.getByRole("textbox", { name: "Your message" });
  await expect(draft).toHaveValue("お茶をお願いします。");
  await draft.fill("温かいお茶をお願いします。");
  const audio = page.waitForResponse((response) =>
    response.url().endsWith("/voice") && response.headers()["content-type"] === "application/octet-stream");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await (await audio).body()).byteLength).toBe(4800);
  await expect(page.getByRole("log")).toContainText("温かいお茶をお願いします。");
  await expect(page.getByRole("button", { name: "Play reply" })).toBeVisible();

  const playbackRequests: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/voice")) playbackRequests.push(request.url());
  });
  await draft.fill("京都のお茶もお願いします。");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("button", { name: "Play reply" })).toHaveCount(2);
  expect(playbackRequests).toHaveLength(1);

  await draft.fill("もう一杯お願いします。");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText(/^Gemini reply audio reached its usage limit.*Try again after/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Record", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Play reply" }).last().click();
  expect(playbackRequests).toHaveLength(2);
  await page.getByRole("button", { name: "Play reply" }).first().click();
  await expect(page.getByText(/^Gemini reply audio reached its usage limit/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Play reply" })).toHaveCount(3);
  expect(playbackRequests).toHaveLength(2);

  const saved = page.url();
  await page.getByRole("link", { name: "All conversations" }).click();
  await expect(page.getByRole("link", { name: /Continue chat/ })).toHaveAttribute("href", new URL(saved).pathname);
  await page.goto("/conversation");
  await expect(page.getByRole("button", { name: /Continue chat/ })).toBeDisabled();
});

test("Speak saves OpenAI for reply audio and uses the OpenAI API-key connection", async ({ page }) => {
  await join(page);
  await page.goto("/conversation/new?mode=speak");
  await page.getByLabel("Voice provider").selectOption("openai");
  await expect(page.getByRole("button", { name: "Start conversation" })).toBeDisabled();
  await page.getByRole("link", { name: "Add or enable an OpenAI API key" }).click();
  const connections = page.locator("#connections");
  const add = connections.locator("form").filter({ has: page.getByRole("button", { name: "Verify and save" }) });
  await add.getByLabel("Connection name").fill("OpenAI voice");
  await add.getByLabel("API key").fill("fixture-metered-key");
  await add.getByRole("button", { name: "Verify and save" }).click();
  await expect(connections.getByText("OpenAI voice", { exact: true })).toBeVisible();
  await page.goto("/conversation/new?mode=speak");
  await page.getByLabel("Voice provider").selectOption("openai");
  await page.getByLabel("Topic").fill("京都の雨");
  await page.getByRole("radio", { name: "I start", exact: true }).check();
  await page.getByRole("button", { name: "Start conversation" }).click();
  await expect(page.getByRole("link", { name: "Enable a Gemini API connection" })).toBeVisible();
  const message = page.getByRole("textbox", { name: "Your message" });
  await message.fill("京都は雨です。");
  const speechResponse = () => page.waitForResponse((response) =>
    response.url().endsWith("/voice") && response.headers()["content-type"] === "application/octet-stream");
  const first = speechResponse();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect((await (await first).body()).byteLength).toBe(9600);
  await page.reload();
  const replay = speechResponse();
  await page.getByRole("button", { name: "Play reply" }).click();
  expect((await (await replay).body()).byteLength).toBe(9600);
});
