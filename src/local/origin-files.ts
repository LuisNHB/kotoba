// wllama's default backend delegates to a cross-origin extension if it exists. For those
// browsers, inject an origin-only backend via CacheManager's published storage interface.
import type { StorageBackend, StorageWriter } from "@wllama/wllama/esm/storage/index.js";

export class OriginFiles implements StorageBackend {
  isSupported() { return Boolean(navigator.storage?.getDirectory); }

  private async directory() {
    return (await navigator.storage.getDirectory()).getDirectoryHandle("kotoba-weights", { create: true });
  }

  async read(key: string) {
    try {
      const directory = await this.directory();
      const file = await directory.getFileHandle(key);
      return await file.getFile();
    }
    catch (error) {
      if (error instanceof DOMException && (error.name === "NotFoundError" || error.name === "TypeMismatchError")) return null;
      throw error;
    }
  }

  async getSize(key: string) { return (await this.read(key))?.size ?? -1; }

  async list() {
    const directory = await this.directory() as FileSystemDirectoryHandle & {
      values(): AsyncIterable<FileSystemHandle>;
    };
    const entries: { key: string; size: number }[] = [];
    for await (const handle of directory.values()) {
      if (handle.kind === "file") entries.push({ key: handle.name, size: (await (handle as FileSystemFileHandle).getFile()).size });
    }
    return entries;
  }

  canWriteAt() { return true; }

  async openWriter(key: string, offset: number): Promise<StorageWriter> {
    const file = await (await this.directory()).getFileHandle(key, { create: true });
    const writer = await file.createWritable({ keepExistingData: offset > 0 });
    await writer.truncate(offset);
    return {
      write: (position, bytes) => writer.write({ type: "write", position, data: new Uint8Array(bytes) }),
      close: () => writer.close(),
    };
  }

  async write(key: string, stream: ReadableStream<Uint8Array>, _hint?: unknown, offset = 0) {
    const writer = await this.openWriter(key, offset);
    const reader = stream.getReader();
    let position = offset;
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        await writer.write(position, chunk.value);
        position += chunk.value.byteLength;
      }
    } finally {
      reader.releaseLock();
      await writer.close();
    }
  }

  async delete(key: string) {
    try { await (await this.directory()).removeEntry(key); }
    catch (error) {
      if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
    }
  }
}
