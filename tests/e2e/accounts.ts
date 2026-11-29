import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { database, origin } from "./environment";

export async function join(page: Page) {
  // Exercise the owner's documented command for each one-use invitation.
  const output = execFileSync(process.execPath, ["--import", "tsx", "scripts/invite.ts"], {
    encoding: "utf8",
    env: { ...process.env, APP_ORIGIN: origin, KOTOBA_DB: database },
  });
  const invitation = output.trim().split("\n").at(-1)!;
  const username = "learner_" + randomBytes(8).toString("hex");
  const password = randomBytes(24).toString("base64url");
  try {
    await page.goto(invitation, { waitUntil: "domcontentloaded" });
  } catch (error) {
    // A fresh Chromium context can abort its initial navigation while starting.
    if (!(error instanceof Error) || !error.message.includes("net::ERR_ABORTED")) {
      throw new Error("Could not open the registration screen.");
    }
    await page.goto(invitation, { waitUntil: "domcontentloaded" }).catch(() => {
      throw new Error("Could not open the registration screen after retrying.");
    });
  }
  await page.getByRole("textbox", { name: "Username" }).fill(username);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your practice" })).toBeVisible();
  const noAi = page.getByRole("button", { name: /Continue without AI/ });
  await expect(page.getByRole("link", { name: /Connect an external AI/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Download a local model/ })).toBeVisible();
  await noAi.click();
  await expect(noAi).toHaveCount(0);
  return { username, password };
}

export async function signIn(page: Page, account: { username: string; password: string }) {
  await page.goto(origin);
  await page.getByRole("textbox", { name: "Username" }).fill(account.username);
  await page.locator('input[name="password"]').fill(account.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your practice" })).toBeVisible();
}
