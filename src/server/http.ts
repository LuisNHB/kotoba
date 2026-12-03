import { AppError, insist } from "../shared/errors";
import { ContentError } from "../content";
import { ProviderError } from "../providers/types";
import { ZodError } from "zod";
export async function readBody(request: Request) {
  insist(
    request.headers.get("content-type")?.split(";")[0] === "application/json",
    "Send a JSON object.",
    415,
  );
  const body = await readBytes(request, 2 * 1024 * 1024, "This file is larger than 2 MiB.");
  try {
    return JSON.parse(body.toString("utf8")) as unknown;
  } catch {
    throw new AppError("The file contains invalid JSON.");
  }
}
export async function readBytes(request: Request, limit: number, tooLarge: string) {
  insist(Number(request.headers.get("content-length") || 0) <= limit, tooLarge, 413);
  const reader = request.body?.getReader();
  insist(reader, "Request data is missing.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new AppError(tooLarge, 413);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}
export async function readForm(request: Request) {
  insist(request.headers.get("content-type")?.split(";")[0] === "application/x-www-form-urlencoded",
    "Submit the form again.", 415);
  insist(Number(request.headers.get("content-length") || 0) <= 8 * 1024, "The form is too large.", 413);
  return request.formData();
}
export function errorResponse(e: unknown) {
  const known = e instanceof AppError || e instanceof ContentError || e instanceof ZodError;
  const message =
    e instanceof ZodError
      ? "Invalid " + (e.issues[0]?.path.join(".") || "request") + ". Check the supplied value."
      : known
        ? e.message
        : "The request could not be completed. Please try again.";
  return Response.json(
    { error: message },
    {
      status: e instanceof AppError ? e.status : known ? 400 : 500,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
export async function providerCall<T>(call: () => T | Promise<T>) {
  try {
    return await call();
  } catch (e) {
    if (e instanceof AppError || e instanceof ContentError) throw e;
    // Public adapter errors only contain fixed application messages.
    throw new AppError(
      e instanceof ProviderError
        ? e.message
        : "The AI connection is unavailable. Check its credentials and model, or try another grading mode.",
      503,
    );
  }
}
