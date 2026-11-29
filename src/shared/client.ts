export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export async function act<T = Record<string, never>>(
  action: string,
  data: object = {},
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, data }),
    signal,
    cache: "no-store",
  });
  const value = await response.json().catch(() => ({ error: "The server could not be reached. Try again." }));
  if (!response.ok) throw new RequestError(value.error || "Request failed.", response.status);
  return value as T;
}
export function errorText(e: unknown) {
  return e instanceof Error ? e.message : "The request failed. Try again.";
}
