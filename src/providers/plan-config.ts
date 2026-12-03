import { ensureEncryption } from "./crypto";
import { apiKeyProviders, ProviderError, type ProviderKind } from "./types";

const uuidHost = /^urn:uuid:[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const loopback = ["localhost", "127.0.0.1", "[::1]"];

export function planConfig() {
  const origin = new URL(process.env.APP_ORIGIN || "http://localhost:3000");
  if (origin.protocol !== "http:" || !loopback.includes(origin.hostname)) {
    throw new ProviderError("ChatGPT plan sign-in is available on local Kotoba installations.");
  }
  const hostId = process.env.OPENAI_PLAN_HOST_ID ?? "";
  if (process.env.OPENAI_PLAN_LOCAL !== "true" || !uuidHost.test(hostId)) {
    throw new ProviderError("Enable local ChatGPT sign-in in Kotoba’s environment configuration.");
  }
  ensureEncryption();
  const callback = new URL("/auth/callback", origin);
  callback.hostname = "127.0.0.1";
  return { hostId, origin: origin.origin, redirectUri: callback.href };
}

export function planBrowserOrigin(host: string | null) {
  try {
    const { port } = new URL(planConfig().origin);
    const suffix = port ? ":" + port : "";
    const hostname = loopback.find((name) => host?.toLowerCase() === name + suffix);
    return hostname ? "http://" + hostname + suffix : undefined;
  } catch {
    return undefined;
  }
}

export function supportedProviders(): ProviderKind[] {
  if (process.env.OPENAI_PLAN_LOCAL !== "true") return [...apiKeyProviders];
  try {
    planConfig();
    return [...apiKeyProviders, "chatgpt"];
  } catch {
    return [...apiKeyProviders];
  }
}

