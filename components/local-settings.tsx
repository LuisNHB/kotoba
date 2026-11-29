"use client";
import { useEffect, useState, useCallback } from "react";
import { Download, Laptop, Trash2 } from "lucide-react";
import type { LocalProgress, LocalStatus } from "@/src/local/model";
import { errorText } from "@/src/shared/client";
import { Decision, InlineError, notify } from "./ui/feedback";
export function LocalSettings({ owner, selectMode }: { owner: string; selectMode: () => Promise<void> }) {
  const [status, setStatus] = useState<LocalStatus | null>(null),
    [operation, setOperation] = useState<"install" | "remove" | null>(null),
    [ask, setAsk] = useState<"install" | "remove" | null>(null),
    [progress, setProgress] = useState<LocalProgress | null>(null),
    [error, setError] = useState("");
  const refresh = useCallback(async () => {
    const model = await import("@/src/local");
    const current = await model.getLocalStatus(owner);
    setStatus(current);
  }, [owner]);
  useEffect(() => {
    let mounted = true;
    void import("@/src/local")
      .then((model) => model.getLocalStatus(owner))
      .then((current) => {
        if (mounted) setStatus(current);
      })
      .catch((error) => {
        if (mounted) setError(errorText(error));
      });
    return () => {
      mounted = false;
    };
  }, [owner]);
  const install = useCallback(async () => {
    setOperation("install");
    setError("");
    setProgress(null);
    try {
      await (await import("@/src/local")).installLocal(owner, setProgress);
      await refresh();
      await selectMode();
      notify("Local model ready.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setOperation(null);
    }
  }, [owner, refresh, selectMode]);
  useEffect(() => {
    const key = "kotoba:confirmed-download:" + owner;
    const run = () => {
      if (sessionStorage.getItem(key) === "yes") {
        sessionStorage.removeItem(key);
        void install();
      }
    };
    const timer = window.setTimeout(run);
    window.addEventListener("kotoba-download", run);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("kotoba-download", run);
    };
  }, [install, owner]);
  async function remove() {
    setOperation("remove");
    setError("");
    try {
      await (await import("@/src/local")).removeLocal();
      await refresh();
      notify("Downloaded model removed from this browser.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setOperation(null);
    }
  }
  return (
    <section className="panel setting" id="local-model">
      <div className="icon-title">
        <Laptop />
        <h2>Local model</h2>
      </div>
      <h3>Qwen3 4B Instruct</h3>
      <p>
        The 2.89 GB model grades on this device with WebGPU. Your practice history is saved to your kotoba
        account. You can also use an external connection or No AI.
      </p>
      <p className="device-state" role="status">
        {!status
          ? "Checking this device…"
          : status.reason ||
            (status.cached
              ? status.consented
                ? "Installed and available for your account."
                : "Installed in this browser. Choose Use on this device to enable it for your account."
              : status.update
                ? "A new model revision is available."
                : status.missing
                  ? "Previously installed model files are missing."
                  : "Ready to download on this device.")}
      </p>
      {status?.warning && <p className="help">{status.warning}</p>}
      {status?.cached && (
        <p className="help">
          {status.persistent
            ? "The browser granted persistent storage."
            : "The browser may evict the files if it needs space."}
        </p>
      )}
      {operation === "install" && (
        <div aria-live="polite">
          <p>
            {progress
              ? `${progress.phase === "verify" ? "Verifying" : "Downloading"} · ${Math.floor((100 * progress.loaded) / progress.total)}%`
              : "Preparing local model…"}
          </p>
          <progress className="meter" max={progress?.total} value={progress?.loaded} />
        </div>
      )}
      <div className="actions">
        <button
          className="btn secondary"
          disabled={!status?.supported || !!operation}
          onClick={() => (status?.cached ? void install() : setAsk("install"))}
        >
          <Download />
          {status?.cached
            ? "Use on this device"
            : status?.update
              ? "Download update"
              : "Download local model"}
        </button>
        {status?.cached && (
          <button className="textbtn destructive" disabled={!!operation} onClick={() => setAsk("remove")}>
            <Trash2 size={15} />
            Remove downloaded model
          </button>
        )}
      </div>
      <InlineError>{error}</InlineError>
      <Decision
        open={ask !== null}
        onOpenChange={(v) => {
          if (!v) setAsk(null);
        }}
        title={ask === "remove" ? "Remove downloaded model?" : "Download Qwen3 4B Instruct?"}
        description={
          ask === "remove"
            ? "This removes the model files for everyone using this browser."
            : "Download and verify 2.89 GB on this device, then use the model for local practice. The download may take several minutes."
        }
        confirm={ask === "remove" ? "Remove model" : "Download 2.89 GB"}
        danger={ask === "remove"}
        onConfirm={() => {
          if (ask === "remove") void remove();
          else void install();
        }}
      />
    </section>
  );
}
