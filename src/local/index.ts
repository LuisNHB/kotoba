import type { Wllama } from "@wllama/wllama";
import { ContentError, validateGrade } from "../content/validation";
import { gradingSchema } from "../content/schemas";
import { cachedModelFor, cancelInstall, deleteFiles, removalKey } from "./device";
import { GradingSlot, InvalidLocalOutput, loadOptions, type LocalRequest, type PrefixTrace } from "./engine";
import { applyRegisterRule } from "./register";
import { compatWasmURL, LocalUnavailableError, silentLogger, wasmURL } from "./model";

export { getLocalStatus, ignoreMissingLocal, installLocal, localGradingProblem, removalKey } from "./device";
export { localModel, localModelChange, LocalUnavailableError } from "./model";
export type { LocalProgress, LocalStatus } from "./model";
export type { LocalRequest, PrefixTrace } from "./engine";

class LocalSession {
  readonly abort = new AbortController();
  private engine?: Wllama;
  private slot?: Promise<GradingSlot>;
  private queue: Promise<unknown> = Promise.resolve();
  loadMs: number | null = null;
  traces: PrefixTrace[] = [];
  constructor(readonly owner: string) {}

  private async load() {
    const model = await cachedModelFor(this.owner);
    this.abort.signal.throwIfAborted();
    const { Wllama } = await import("@wllama/wllama");
    this.abort.signal.throwIfAborted();
    const start = performance.now();
    const firefox = /Firefox\//.test(navigator.userAgent);
    for (const cpuOnly of [false, true]) {
      this.abort.signal.throwIfAborted();
      const engine = new Wllama({ default: wasmURL }, { allowOffline: true, suppressNativeLog: true, logger: silentLogger });
      this.engine = engine;
      engine.setCompat({ wasm: compatWasmURL });
      try {
        // Let the inference worker initialize its own adapter. The same verified files also work on CPU.
        await engine.loadModel(model, {
          ...loadOptions,
          ...(firefox || cpuOnly ? { n_batch: 64, n_ubatch: 32 } : {}),
          ...(cpuOnly ? { n_gpu_layers: 0 } : {}),
        });
        this.abort.signal.throwIfAborted();
        this.loadMs = performance.now() - start;
        return new GradingSlot(engine);
      } catch {
        await engine.exit().catch(() => undefined);
        this.engine = undefined;
      }
    }
    this.abort.signal.throwIfAborted();
    throw new LocalUnavailableError("The local model could not start on this device.");
  }

  execute(request: LocalRequest, prepare = false) {
    const operation = this.queue.then(async () => {
      this.abort.signal.throwIfAborted();
      request.signal?.throwIfAborted();
      this.slot ??= this.load().catch((error: unknown) => { this.slot = undefined; throw error; });
      const slot = await this.slot;
      this.abort.signal.throwIfAborted();
      const signals = [this.abort.signal, AbortSignal.timeout(request.task === "generate" ? 480_000 : 180_000)];
      if (request.signal) signals.push(request.signal);
      const signal = AbortSignal.any(signals);
      const result = await slot.complete(request, signal, prepare);
      this.abort.signal.throwIfAborted();
      if (result) {
        this.traces = [...this.traces.slice(-63), result.trace];
        return result.value;
      }
      return null;
    });
    this.queue = operation.catch(() => undefined);
    return operation;
  }

  async dropPrefix() {
    await this.queue;
    if (this.slot) (await this.slot).invalidate();
  }

  async dispose() {
    this.abort.abort();
    this.traces = [];
    if (this.engine) await this.engine.exit().catch(() => undefined);
  }
}

let active: LocalSession | undefined;
let watching = false;

function session(owner: string) {
  if (!watching && typeof window !== "undefined") {
    watching = true;
    window.addEventListener("storage", (event) => {
      if (event.key === removalKey || event.key === "kotoba:model:logout") void discard();
    });
  }
  if (active?.owner !== owner) {
    void discard();
    active = new LocalSession(owner);
  }
  return active;
}

async function discard() {
  const previous = active;
  active = undefined;
  if (previous) await previous.dispose();
}

/** Clear owner-specific model memory; safe on logout even when local AI has never been used. */
export async function clearLocalSession() {
  cancelInstall();
  await discard();
  if (typeof window !== "undefined") {
    try { localStorage.setItem("kotoba:model:logout", crypto.randomUUID()); } catch { /* No stored private state. */ }
  }
}

export async function removeLocal() { await discard(); await deleteFiles(); }

export async function prepareLocal(owner: string, revision: string | number, system: string) {
  await session(owner).execute({ owner, revision, task: "grade", system, input: "", schema: gradingSchema }, true);
}

export function runLocal(request: LocalRequest): Promise<unknown> {
  return session(request.owner).execute(request);
}

/** A structurally unusable local answer gets a single fresh, bounded repair on the same exercise. */
export async function gradeLocal(request: LocalRequest, original: string) {
  const exercise = JSON.parse(request.input) as { references: string[] };
  const validate = (value: unknown) => applyRegisterRule(validateGrade(value, original), original, exercise.references);
  try {
    return validate(await runLocal(request));
  } catch (error) {
    if (!(error instanceof ContentError || error instanceof InvalidLocalOutput)) throw error;
    const input = JSON.stringify({
      exercise,
      repair: `Correct the output validation problem and grade this exercise afresh: ${error.message}`,
    });
    return validate(await runLocal({ ...request, input }));
  }
}

/** Diagnostics contain only the runtime's counters and timings. There is no persisted prompt cache. */
export function localMeasurements(owner: string) {
  if (active?.owner !== owner) return { loadMs: null, traces: [] };
  return { loadMs: active.loadMs, traces: active.traces.map((trace) => ({ ...trace })) };
}

/** Used by the hardware check to measure two independent grades with the same loaded weights. */
export async function resetLocalMeasurementPrefix(owner: string) {
  if (active?.owner === owner) await active.dropPrefix();
}
