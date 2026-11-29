import { readFile } from "node:fs/promises";
import path from "node:path";
import { localModel } from "@/src/local/model";

export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ file: string }> }) {
  if ((await context.params).file !== `${localModel.runtime}.wasm`) {
    return new Response(null, { status: 404 });
  }
  const file = path.join(process.cwd(), "node_modules/@wllama/wllama/esm/wasm/wllama.wasm");
  const bytes = await readFile(file);
  return new Response(bytes, {
    headers: { "Content-Type": "application/wasm", "Cache-Control": "public, max-age=31536000, immutable" },
  });
}
