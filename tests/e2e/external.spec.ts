import { expect, test, type Page } from "@playwright/test";
import { join } from "./accounts";

async function expectGradingTint(page: Page, channel: "red" | "green", time: number) {
  const flash = page.locator(".grading-flash");
  await expect(flash).toHaveCSS("animation-duration", "0.5s");
  await flash.evaluate(async (element, time) => {
    const [animation] = element.getAnimations();
    animation.pause();
    await animation.ready;
    animation.currentTime = time;
  }, time);

  const png = await page.screenshot({ clip: { x: 640, y: 700, width: 1, height: 1 } });
  const [red, green, blue] = await page.evaluate(async (source) => {
    const image = new Image();
    image.src = `data:image/png;base64,${source}`;
    await image.decode();
    const context = document.createElement("canvas").getContext("2d")!;
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(0, 0, 1, 1).data);
  }, png.toString("base64"));
  const tint = channel === "red" ? red : green;
  const other = channel === "red" ? green : red;
  expect(tint - Math.max(other, blue)).toBeGreaterThan(20);
}

test("external fallback persists a real attempt and pairs numbered Japanese feedback with one toast", async ({
  page,
}) => {
  await join(page);
  await page.getByRole("button", { name: "Toggle light or dark theme" }).click();
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(25, 25, 29)");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Settings" })
    .click();
  const add = page
    .locator("#connections form")
    .filter({ has: page.getByRole("button", { name: "Verify and save" }) });
  for (const [name, key] of [
    ["Primary test key", "fixture-primary-key"],
    ["Metered test key", "fixture-metered-key"],
  ]) {
    await add.getByLabel("Connection name").fill(name);
    await add.getByLabel("API key").fill(key);
    await add.getByRole("button", { name: "Verify and save" }).click();
    await expect(page.locator("#connections").getByText(name, { exact: true })).toBeVisible();
    await expect(add.getByLabel("API key")).toHaveValue("");
    expect(await page.locator("#connections").innerText()).not.toContain(key);
  }
  await page.getByRole("button", { name: /^External AI/ }).click();
  await expect(page.getByRole("button", { name: /^External AI/ })).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Overview" })
    .click();
  await page.getByRole("link", { name: "Start practice" }).click();
  const answer = page.getByRole("textbox", { name: "Japanese translation" });
  const submit = page.getByRole("button", { name: "Submit", exact: true });
  const practice = page.locator(".practice-wrap");
  await expect(answer).toHaveCSS("border-bottom-width", "3px");
  const clockStart = Date.now();
  await page.clock.install({ time: clockStart });
  await page.clock.pauseAt(clockStart + 1000);
  await answer.fill("毎朝に、水に飲む。");
  const fieldPosition = await answer.boundingBox();
  await answer.press("Enter");
  await expect(answer).toHaveCSS("border-bottom-color", "rgb(255, 65, 72)");
  await expectGradingTint(page, "red", 250);
  expect(await answer.boundingBox()).toEqual(fieldPosition);
  await expect(answer).toHaveValue("毎朝に、水に飲む。");
  await expect(submit).toBeDisabled();
  await page.clock.runFor(499);
  await expect(answer).toHaveCSS("border-bottom-color", "rgb(255, 65, 72)");
  await page.clock.runFor(1);
  await expect(page.getByRole("status").filter({ hasText: /^Try again$/ })).toHaveCSS(
    "color",
    "rgb(255, 65, 72)",
  );
  await expect(practice).not.toHaveAttribute("data-grading-feedback");
  await expect(
    page.getByText("Used Metered test key as the fallback connection.", { exact: true }),
  ).toHaveCount(1);
  await expect(page.locator(".original-answer .anchor")).toHaveText(["に1", "に2"]);
  const feedback = page.getByRole("list", { name: "Feedback" });
  await expect(feedback.locator(".marker")).toHaveText(["1.", "2."]);
  await expect(feedback.locator(".marker").first()).toHaveCSS("color", "rgb(239, 170, 195)");
  await expect(feedback.getByRole("listitem").getByRole("paragraph")).toHaveText([
    "Remove に after 毎朝. 毎朝 already tells you when you drink, while a clock time such as 七時 can take に.",
    "Change 水に to 水を. Water is what you drink, so を marks it as the object of 飲む.",
  ]);
  await expect(feedback.locator(".feedback-edit")).toHaveCount(0);
  await expect(feedback).not.toContainText("毎朝、水を飲みます");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(answer).toHaveValue("");
  await expect(answer).toBeFocused();
  await answer.fill("朝ごとにお水を飲みます。");
  await answer.press("Enter");
  await expect(answer).toHaveCSS("border-bottom-color", "rgb(47, 180, 76)");
  await expectGradingTint(page, "green", 250);
  await page.clock.runFor(499);
  await expect(answer).toHaveCSS("border-bottom-color", "rgb(47, 180, 76)");
  await page.clock.runFor(1);
  const correct = page.getByRole("status").filter({ hasText: /^Correct$/ });
  await expect(correct).toHaveCSS("color", "rgb(47, 180, 76)");
  await page.clock.resume();
  await page.reload();
  await expect(page.getByRole("heading", { name: "This is my book." })).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
  await answer.fill("これは私の本だ。");
  await answer.press("Enter");
  await expect(practice).toHaveAttribute("data-grading-feedback", "correct");
  await expect(submit).toBeDisabled();
  await expect(answer).toHaveCSS("border-bottom-color", "rgb(217, 146, 174)");
  await expectGradingTint(page, "green", 350);
  await page.clock.runFor(500);
  await expect(correct).toHaveCSS("color", "rgb(47, 180, 76)");
  await expect(feedback.getByRole("listitem")).toHaveCount(1);
  await expect(feedback.locator(".marker")).toHaveCount(0);
  await expect(page.getByText("Tip", { exact: true })).toHaveCSS("color", "rgb(239, 170, 195)");

  await page.clock.resume();
  await page.locator(".graded-actions").getByRole("button", { name: "Next sentence" }).click();
  await expect(page.getByRole("heading", { name: "I read a book every day." })).toBeVisible();
  await answer.fill("公園へ行きました。");
  await submit.click();
  await expect(page.getByRole("status").filter({ hasText: /^Try again$/ })).toBeVisible();
  await expect(feedback.getByRole("paragraph")).toHaveText(
    "The sentence describes a past trip to the park, while the prompt calls for a daily reading habit.",
  );
  await expect(feedback.locator(".feedback-edit")).toHaveText("毎日、本を読みます。");
  await expect(page.locator(".original-answer .anchor")).toHaveText("公園へ行きました。");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(answer).toHaveValue("");
});
