export const localModel = {
  name: "Qwen3 4B Instruct",
  revision: "a06e946bb6b655725eafa393f4a9745d460374c9",
  file: "Qwen3-4B-Instruct-2507-Q5_K_M.gguf",
  bytes: 2_889_514_080,
  sha256: "5bde5e9d883622acb02bf77fe7dcbc56a8b9a9ad4be78a72ca23a532658b4ecb",
  runtime: "wllama-4.0.0",
} as const;

export const modelURL = `https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/${localModel.revision}/${localModel.file}`;
export const wasmURL = `/local-runtime/${localModel.runtime}.wasm`;
export const compatWasmURL = `/local-runtime/${localModel.runtime}-compat.wasm`;

const quiet = () => {};
export const silentLogger = { log: quiet, debug: quiet, warn: quiet, error: quiet };

export type LocalProgress = { phase: "download" | "verify"; loaded: number; total: number };
export const localModelChange = "kotoba-local-model-change";
export class LocalUnavailableError extends Error { override name = "LocalUnavailableError"; }
export type LocalStatus = {
  name: string;
  bytes: number;
  supported: boolean;
  reason: string | null;
  warning: string | null;
  cached: boolean;
  consented: boolean;
  missing: boolean;
  ignored: boolean;
  update: boolean;
  persistent: boolean | null;
};
