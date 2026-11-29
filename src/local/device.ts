import type { Model, ModelManager } from "@wllama/wllama";
import { OriginFiles } from "./origin-files";
import { localModel, modelURL, silentLogger, type LocalProgress, type LocalStatus } from "./model";

const installKey = "kotoba:model:installed";
const verifiedKey = "kotoba:model:verified";
const consentPrefix = "kotoba:model:consent:";
const ignorePrefix = "kotoba:model:ignore:";
export const removalKey = "kotoba:model:removed";
const artifactLock = "kotoba-model-artifacts";
let managerPromise: Promise<ModelManager> | undefined;
let currentDownload: AbortController | undefined;

async function getManager() {
  if (!managerPromise) {
    managerPromise = import("@wllama/wllama").then(({ ModelManager, CacheManager }) => new ModelManager({
      cacheManager: "crossOriginStorage" in navigator ? new CacheManager([new OriginFiles()]) : undefined,
      allowOffline: true, parallelDownloads: 1, logger: silentLogger,
    })).catch((error: unknown) => { managerPromise = undefined; throw error; });
  }
  return managerPromise;
}

async function getPinnedFile(manager: ModelManager) {
  const models = await manager.getModels();
  const file = models.find((model) =>
    model.url === modelURL && model.size === localModel.bytes && model.files.length === 1 &&
    model.files[0].size === localModel.bytes && model.files[0].metadata.originalURL === modelURL,
  );
  if (!file) return undefined;
  const [blob] = await file.open();
  return blob?.size === localModel.bytes ? { model: file, blob } : undefined;
}

async function readCapability(): Promise<{ reason: string | null; warning: string | null }> {
  const unsupported = (reason: string) => ({ reason, warning: null });
  if (!window.isSecureContext || !navigator.storage?.getDirectory) {
    return unsupported("Local AI needs HTTPS or localhost and access to browser storage.");
  }
  if (!navigator.gpu || !("Suspending" in WebAssembly)) {
    return unsupported("Use a desktop browser with WebGPU and WebAssembly JSPI, such as current Chrome or Edge.");
  }
  try {
    await navigator.storage.getDirectory();
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter || adapter.info?.isFallbackAdapter) return unsupported("A hardware WebGPU adapter is required.");
    const requiredLimits = { maxStorageBufferBindingSize: 128 * 1024 ** 2, maxBufferSize: 256 * 1024 ** 2 };
    if (adapter.limits.maxStorageBufferBindingSize < requiredLimits.maxStorageBufferBindingSize ||
        adapter.limits.maxBufferSize < requiredLimits.maxBufferSize) return unsupported("This GPU has insufficient buffer capacity.");
    const device = await adapter.requestDevice({ requiredLimits });
    device.destroy();
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    const marginal = (memory !== undefined && memory <= 4) || adapter.limits.maxBufferSize < 512 * 1024 ** 2;
    return { reason: null, warning: marginal ? "This device may grade slowly or run out of graphics memory." : null };
  } catch {
    return unsupported("The browser could not open its GPU or private file storage. Try another browser or another AI mode.");
  }
}

let capability: Promise<{ reason: string | null; warning: string | null }> | undefined;
function probe() {
  // Acquire and release a probe device once per tab, outside the heavy inference worker.
  capability ??= readCapability();
  return capability;
}

export async function getLocalStatus(owner: string): Promise<LocalStatus> {
  const result: LocalStatus = {
    name: localModel.name, bytes: localModel.bytes, supported: false, reason: null, warning: null,
    cached: false, consented: false, missing: false, ignored: false, update: false, persistent: null,
  };
  if (typeof window === "undefined") return { ...result, reason: "Local AI runs in your browser." };
  try {
    const { reason, warning } = await probe();
    result.reason = reason;
    result.warning = warning;
    const installed = localStorage.getItem(installKey);
    result.consented = localStorage.getItem(consentPrefix + owner) === localModel.revision;
    result.ignored = sessionStorage.getItem(ignorePrefix + owner) === localModel.revision;
    result.update = Boolean(installed && installed !== localModel.revision);
    if (navigator.storage && "getDirectory" in navigator.storage) {
      const cached = await getPinnedFile(await getManager());
      result.cached = Boolean(cached) && localStorage.getItem(verifiedKey) === localModel.sha256;
      result.missing = result.consented && installed === localModel.revision && !result.cached;
      result.persistent = await navigator.storage.persisted?.().catch(() => null) ?? null;
      if (!result.reason && !cached) {
        const estimates = await navigator.storage.estimate?.().catch(() => undefined);
        const required = localModel.bytes + 96 * 1024 ** 2;
        if (estimates?.quota !== undefined && estimates.usage !== undefined) {
          const manager = await getManager();
          const key = await manager.cacheManager.getNameFromURL(modelURL);
          const partial = Math.max(0, Math.min(await manager.cacheManager.getSize(key), localModel.bytes));
          if (estimates.quota - estimates.usage + partial < required) result.reason = "Free about 3 GB of browser storage to install this model.";
        }
      }
    }
    result.supported = !result.reason;
    return result;
  } catch {
    return { ...result, supported: false, reason: "Private browser storage is unavailable. Check this site's storage permissions." };
  }
}

export function ignoreMissingLocal(owner: string) {
  sessionStorage.setItem(ignorePrefix + owner, localModel.revision);
}

function exclusively<T>(work: () => Promise<T>) {
  return navigator.locks?.request ? navigator.locks.request(artifactLock, work) : work();
}

async function verifyFile(blob: Blob, report: (progress: LocalProgress) => void, signal: AbortSignal) {
  const { createSHA256 } = await import("hash-wasm");
  const hash = await createSHA256();
  const reader = blob.stream().getReader();
  let loaded = 0;
  let lastReport = -Infinity;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      hash.update(value);
      loaded += value.length;
      if (performance.now() - lastReport > 150 || loaded === blob.size) {
        report({ phase: "verify", loaded, total: localModel.bytes });
        lastReport = performance.now();
      }
    }
    return loaded === localModel.bytes && hash.digest("hex") === localModel.sha256;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** The only path which may fetch weights. The caller obtains device consent before invoking it. */
export async function installLocal(owner: string, onProgress: (progress: LocalProgress) => void = () => {}) {
  const status = await getLocalStatus(owner);
  if (!status.supported) throw new Error(status.reason ?? "The model cannot run on this device.");
  const controller = new AbortController();
  currentDownload?.abort();
  currentDownload = controller;
  // Ask immediately after the user's click; the browser makes the persistence decision.
  await navigator.storage.persist?.().catch(() => false);
  try {
    await exclusively(async () => {
      controller.signal.throwIfAborted();
      const manager = await getManager();
      let pinned = await getPinnedFile(manager);
      if (!pinned) {
        localStorage.removeItem(verifiedKey);
        await manager.downloadModel(modelURL, {
          signal: controller.signal, retries: 2,
          progressCallback: ({ loaded }) => onProgress({ phase: "download", loaded, total: localModel.bytes }),
        });
        pinned = await getPinnedFile(manager);
      }
      if (!pinned) throw new Error("The model download is incomplete. You can resume it in Settings.");
      if (localStorage.getItem(verifiedKey) !== localModel.sha256) {
        if (!await verifyFile(pinned.blob, onProgress, controller.signal)) {
          await pinned.model.remove();
          throw new Error("The model checksum did not match. Choose Download again to get a new copy.");
        }
      }
      controller.signal.throwIfAborted();
      localStorage.setItem(verifiedKey, localModel.sha256);
      localStorage.setItem(installKey, localModel.revision);
      localStorage.setItem(consentPrefix + owner, localModel.revision);
      sessionStorage.removeItem(ignorePrefix + owner);
    });
  } catch (error) {
    if (controller.signal.aborted) throw new Error("Local model setup was cancelled.");
    if (error instanceof Error && error.message.startsWith("The model")) throw error;
    throw new Error("Could not save the local model. Check the connection and available storage, then resume in Settings.");
  } finally {
    if (currentDownload === controller) currentDownload = undefined;
  }
  return getLocalStatus(owner);
}

export function cancelInstall() { currentDownload?.abort(); }

export async function cachedModelFor(owner: string): Promise<Model> {
  if (localStorage.getItem(consentPrefix + owner) !== localModel.revision) {
    throw new Error("Choose the local model on this device in Settings first.");
  }
  const capability = await probe();
  if (capability.reason) throw new Error(capability.reason);
  const pinned = await getPinnedFile(await getManager());
  if (!pinned || localStorage.getItem(verifiedKey) !== localModel.sha256) {
    throw new Error("The local model is missing. Open Settings to download it or choose another mode.");
  }
  return pinned.model;
}

export async function deleteFiles() {
  cancelInstall();
  // Tell other tabs to release their workers before opening or deleting shared files.
  localStorage.setItem(removalKey, crypto.randomUUID());
  await exclusively(async () => {
    const manager = await getManager();
    const urlRoot = modelURL.slice(0, modelURL.indexOf("/resolve/") + "/resolve/".length);
    const files = await manager.getModels({ includeInvalid: true });
    for (const model of files) {
      if (model.url.startsWith(urlRoot)) await model.remove();
    }
    // Interrupted downloads can lack a complete model record.
    await manager.cacheManager.delete(modelURL);
    localStorage.removeItem(verifiedKey);
    localStorage.removeItem(installKey);
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(consentPrefix)) localStorage.removeItem(key);
    }
  });
}
