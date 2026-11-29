import { randomBytes } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { origin } from "./environment";

export async function join(page: Page) {
  const username = "learner_" + randomBytes(8).toString("hex");
  const password = randomBytes(24).toString("base64url");
  try {
    await page.goto(origin, { waitUntil: "domcontentloaded" });
  } catch (error) {
    // A fresh Chromium context can abort its initial navigation while starting.
    if (!(error instanceof Error) || !error.message.includes("net::ERR_ABORTED")) throw error;
    await page.goto(origin, { waitUntil: "domcontentloaded" });
  }
  await page.getByRole("button", { name: "Create an account", exact: true }).click();
  await page.getByRole("textbox", { name: "Username" }).fill(username);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your practice" })).toBeVisible();
  const noAi = page.getByRole("button", { name: /Continue without AI/ });
  await expect(page.getByRole("link", { name: /Connect an external AI/ })).toBeVisible();
  await noAi.click();
  await expect(noAi).toHaveCount(0);
  return { username, password };
}

export async function signIn(page: Page, account: { username: string; password: string }, site = origin) {
  await page.goto(site);
  await page.getByRole("textbox", { name: "Username" }).fill(account.username);
  await page.locator('input[name="password"]').fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your practice" })).toBeVisible();
}
