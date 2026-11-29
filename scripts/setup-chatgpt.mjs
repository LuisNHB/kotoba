import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

const origin = new URL(process.env.APP_ORIGIN || "http://localhost:3000");
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
if (!loopback || origin.protocol !== "http:" || process.env.OPENAI_PLAN_APPROVED === "true") {
  console.error("Use an OpenAI-registered client for your hosted Kotoba instance. See docs/providers.md.");
  process.exit(1);
}

origin.hostname = "127.0.0.1";
const hostId = process.env.OPENAI_PLAN_HOST_ID || `urn:uuid:${randomUUID()}`;
const encryptionKey = process.env.KOTOBA_ENCRYPTION_KEY || randomBytes(32).toString("base64");
const decodedKey = Buffer.from(encryptionKey, "base64");
if (decodedKey.length !== 32 || decodedKey.toString("base64") !== encryptionKey ||
    !/^urn:uuid:[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(hostId)) {
  console.error("Check the existing Kotoba encryption key and ChatGPT host ID before running setup.");
  process.exit(1);
}

try {
  writeFileSync(".env.local", [
    `APP_ORIGIN=${origin.origin}`,
    "OPENAI_PLAN_LOCAL=true",
    `OPENAI_PLAN_HOST_ID=${hostId}`,
    `KOTOBA_ENCRYPTION_KEY=${encryptionKey}`,
    "",
  ].join("\n"), { mode: 0o600, flag: "wx" });
} catch (error) {
  if (error.code !== "EEXIST") throw error;
  console.error(".env.local already exists. Use the local configuration in docs/providers.md to keep its current settings.");
  process.exit(1);
}

console.log(`ChatGPT sign-in is configured for ${origin.origin}. Start Kotoba with npm run dev -- --hostname 127.0.0.1 --port ${origin.port || "80"}.`);
