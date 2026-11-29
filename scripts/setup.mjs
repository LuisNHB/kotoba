import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline/promises";
import { parseArgs, parseEnv } from "node:util";

async function setup() {
  const { values } = parseArgs({ options: { yes: { type: "boolean" } } });
  if (existsSync(".env")) {
    console.log(".env already exists. Edit it to change your configuration.");
    return;
  }

  const template = readFileSync(".env.example", "utf8");
  const defaults = parseEnv(template);
  const local = existsSync(".env.local") ? parseEnv(readFileSync(".env.local", "utf8")) : {};
  const defaultOrigin = process.env.APP_ORIGIN || local.APP_ORIGIN || defaults.APP_ORIGIN;
  let input = defaultOrigin;
  if (!values.yes && stdin.isTTY && stdout.isTTY) {
    const prompt = createInterface({ input: stdin, output: stdout });
    try {
      input = (await prompt.question(`App origin [${defaultOrigin}] `)).trim() || defaultOrigin;
    } finally {
      prompt.close();
    }
  }

  const origin = URL.parse(input);
  const loopback = origin && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  if (!origin || (origin.protocol !== "https:" && !(origin.protocol === "http:" && loopback)) ||
      origin.username || origin.password || origin.href !== origin.origin + "/") {
    throw new Error("Enter an HTTPS origin such as https://study.example.com or a loopback HTTP origin such as http://localhost:3000.");
  }

  const encryptionKey = process.env.KOTOBA_ENCRYPTION_KEY || local.KOTOBA_ENCRYPTION_KEY ||
    randomBytes(32).toString("base64");
  const decodedKey = Buffer.from(encryptionKey, "base64");
  if (decodedKey.length !== 32 || decodedKey.toString("base64") !== encryptionKey) {
    throw new Error("KOTOBA_ENCRYPTION_KEY must be a base64-encoded 32-byte key.");
  }

  const configuration = template
    .replace(/^APP_ORIGIN=.*$/m, `APP_ORIGIN=${origin.origin}`)
    .replace(/^KOTOBA_ENCRYPTION_KEY=.*$/m, `KOTOBA_ENCRYPTION_KEY=${encryptionKey}`);
  try {
    writeFileSync(".env", configuration, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    console.log(".env already exists. Edit it to change your configuration.");
    return;
  }
  console.log(`Created .env for ${origin.origin}. Start kotoba with npm run dev or docker compose up --build.`);
}

setup().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
