import { readFile } from "node:fs/promises";
import path from "node:path";
import { localModel } from "@/src/local/model";

export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ file: string }> }) {
  const { file } = await context.params;
  const bytes = file === `${localModel.runtime}.wasm`
    ? await readFile(path.join(process.cwd(), "node_modules/@wllama/wllama/esm/wasm/wllama.wasm"))
    : file === `${localModel.runtime}-compat.wasm`
      ? await readFile(path.join(process.cwd(), "node_modules/@wllama/wllama-compat/wasm/wllama.wasm"))
      : null;
  if (!bytes) return new Response(null, { status: 404 });
  return new Response(bytes, {
    headers: { "Content-Type": "application/wasm", "Cache-Control": "public, max-age=31536000, immutable" },
  });
}
