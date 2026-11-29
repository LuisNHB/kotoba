import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { ProviderError } from "./types";

function key(): Buffer {
  const value = process.env.KOTOBA_ENCRYPTION_KEY ?? "";
  const bytes = Buffer.from(value, "base64");
  if (bytes.length !== 32 || bytes.toString("base64") !== value) {
    throw new ProviderError(
      "The site owner must configure a 32-byte KOTOBA_ENCRYPTION_KEY before saving AI connections.",
    );
  }
  return bytes;
}

export function ensureEncryption() {
  key();
}

export function digest(text: string) {
  return createHash("sha256").update(text).digest("base64url");
}

export function seal(data: unknown, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(data), "utf8"), cipher.final()]);
  return [iv, encrypted, cipher.getAuthTag()].map((part) => part.toString("base64url")).join(".");
}

export function unseal<T>(value: string, context: string): T {
  const decryptionKey = key();
  try {
    const [iv, bytes, tag] = value.split(".").map((part) => Buffer.from(part, "base64url"));
    if (iv.length !== 12 || tag.length !== 16) throw new Error();
    const cipher = createDecipheriv("aes-256-gcm", decryptionKey, iv);
    cipher.setAAD(Buffer.from(context));
    cipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([cipher.update(bytes), cipher.final()]).toString("utf8")) as T;
  } catch {
    throw new ProviderError(
      "The saved connection could not be opened. Check the site encryption key or reconnect.",
    );
  }
}
