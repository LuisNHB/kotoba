import { randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { database, directory, origin } from "./environment";

// An existing path is an error. This process owns only the directory it created.
mkdirSync(directory, { mode: 0o700 });
process.on("exit", () => rmSync(directory, { recursive: true, force: true }));
const env = {
  ...process.env,
  APP_ORIGIN: origin,
  KOTOBA_DB: database,
  KOTOBA_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  NEXT_TELEMETRY_DISABLED: "1",
  OPENAI_PLAN_APPROVED: "false",
  OPENAI_PLAN_LOCAL: "false",
};
const migration = spawnSync(process.execPath, ["--import", "tsx", "scripts/migrate.ts"], {
  env,
  stdio: "inherit",
});
if (migration.error) throw migration.error;
if (migration.status !== 0) throw new Error("Could not migrate the disposable test database.");
const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const mode = process.env.KOTOBA_E2E_PRODUCTION === "1" ? "start" : "dev";
const server = spawn(
  process.execPath,
  ["--import", "./tests/e2e/provider-peer.mjs", next, mode, "--hostname", "127.0.0.1", "--port", "3210"],
  {
    env,
    stdio: "inherit",
  },
);
process.on("SIGTERM", () => server.kill("SIGTERM"));
process.on("SIGINT", () => server.kill("SIGINT"));
server.on("exit", (code, signal) => {
  process.exitCode = signal ? 0 : (code ?? 1);
});
