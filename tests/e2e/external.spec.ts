import { expect, test } from "@playwright/test";
import { join } from "./accounts";

test("external fallback persists a real attempt and pairs numbered Japanese feedback with one toast", async ({
  page,
}) => {
  await join(page);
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
  await answer.fill("毎朝に、水に飲む。");
  await answer.press("Enter");
  await expect(
    page.getByText("Used Metered test key as the fallback connection.", { exact: true }),
  ).toHaveCount(1);
  await expect(page.getByRole("status").filter({ hasText: /^Try again$/ })).toBeVisible();
  await expect(page.locator(".original-answer .anchor")).toHaveText(["に1", "に2"]);
  await expect(page.locator(".feedback-list li").nth(0)).toContainText("毎朝 gives the time by itself.");
  await expect(page.locator(".feedback-list li").nth(1)).toContainText("Use を to mark water");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(answer).toHaveValue("");
  await expect(answer).toBeFocused();
  await answer.fill("朝ごとにお水を飲みます。");
  await answer.press("Enter");
  await expect(page.getByRole("status").filter({ hasText: /^Correct$/ })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "This is my book." })).toBeVisible();
});
