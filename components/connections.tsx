"use client";
import { useState } from "react";
import { ArrowUp, ArrowDown, KeyRound, RefreshCw, Unplug, Trash2 } from "lucide-react";
import { apiKeyProviders, providerNames, type PublicConnection } from "@/src/providers/types";
import type { getPlanAvailability } from "@/src/providers/oauth";
import { act, errorText } from "@/src/shared/client";
import { Decision, InlineError, notify } from "./ui/feedback";
type Props = {
  connections: PublicConnection[];
  setConnections: (v: PublicConnection[]) => void;
  plan: ReturnType<typeof getPlanAvailability>;
  onChange: () => void;
};
export function Connections({ connections, setConnections, plan, onChange }: Props) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [confirm, setConfirm] = useState<{ id: string; action: "remove" | "disconnect" } | null>(null);
  async function perform(action: string, data: object, message: string) {
    setBusy(true);
    setError("");
    try {
      const r = await act<{ connections: PublicConnection[]; revocationConfirmed?: boolean }>(
        "provider." + action,
        data,
      );
      setConnections(r.connections);
      onChange();
      notify(
        r.revocationConfirmed === false
          ? "Disconnected here. Check the provider’s access settings to confirm revocation."
          : message,
      );
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  function order(from: number, to: number) {
    const ids = connections.map((c) => c.id);
    const [id] = ids.splice(from, 1);
    ids.splice(to, 0, id);
    void perform("order", { ids }, "Fallback order saved.");
  }
  return (
    <section id="connections" className="panel setting">
      <h2>External connections</h2>
      <p>
        External grading sends the teaching instructions, English sentence, references and your answer. If
        your selected connection fails, kotoba tries enabled connections in the order below. A metered key can
        incur charges automatically.
      </p>
      {connections.map((c, i) => (
        <div key={c.id} className="connection">
          <div className="section-heading">
            <div>
              <strong>{c.name}</strong>
              <p>
                {c.kind === "chatgpt" ? "ChatGPT plan" : providerNames[c.kind] + " API key"}{" "}
                · {c.status} {c.maskedSecret}
              </p>
            </div>
            <div className="actions tight">
              <button
                className="iconbtn"
                disabled={busy || i === 0}
                aria-label={`Move ${c.name} up`}
                onClick={() => order(i, i - 1)}
              >
                <ArrowUp />
              </button>
              <button
                className="iconbtn"
                disabled={busy || i === connections.length - 1}
                aria-label={`Move ${c.name} down`}
                onClick={() => order(i, i + 1)}
              >
                <ArrowDown />
              </button>
            </div>
          </div>
          <label className="check">
            <input
              type="checkbox"
              disabled={busy || c.status !== "ready"}
              checked={c.enabled}
              onChange={(e) =>
                perform("update", { id: c.id, enabled: e.target.checked }, "Connection updated.")
              }
            />
            Enabled for inference and fallback
          </label>
          {c.status === "ready" && (
            <label>
              Model
              <select
                value={c.model}
                disabled={busy}
                onChange={(e) => perform("update", { id: c.id, model: e.target.value }, "Model verified.")}
              >
                {c.models.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
          )}
          <details>
            <summary>Edit connection</summary>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const form = e.currentTarget,
                  f = new FormData(form),
                  key = String(f.get("key") || "");
                if (
                  await perform(
                    "update",
                    { id: c.id, name: f.get("name"), ...(key ? { key } : {}) },
                    "Connection saved.",
                  )
                )
                  form.reset();
              }}
            >
              <label>
                Connection name
                <input name="name" defaultValue={c.name} required maxLength={80} />
              </label>
              {c.kind !== "chatgpt" && (
                <label>
                  Replacement API key
                  <input
                    type="password"
                    autoComplete="off"
                    name="key"
                    placeholder="Enter a new key to replace the saved one"
                  />
                </label>
              )}
              <button className="btn secondary" disabled={busy}>
                Save connection
              </button>
            </form>
          </details>
          {c.kind === "chatgpt" && c.status !== "ready" && plan.available && (
            <form method="post" action="/api/oauth/start">
              <input type="hidden" name="connectionId" value={c.id} />
              <button className="btn secondary">Reconnect ChatGPT</button>
            </form>
          )}
          <div className="actions">
            <button
              className="textbtn"
              disabled={busy || c.status !== "ready"}
              onClick={() => perform("refresh", { id: c.id }, "Models refreshed.")}
            >
              <RefreshCw size={15} />
              Refresh models
            </button>
            {c.status !== "disconnected" && (
              <button
                className="textbtn"
                disabled={busy}
                onClick={() => setConfirm({ id: c.id, action: "disconnect" })}
              >
                <Unplug size={15} />
                Disconnect
              </button>
            )}
            <button
              className="textbtn destructive"
              disabled={busy}
              onClick={() => setConfirm({ id: c.id, action: "remove" })}
            >
              <Trash2 size={15} />
              Remove
            </button>
          </div>
        </div>
      ))}
      <h3>Add an API key</h3>
      <p className="help">
        Saving a key or changing a model runs a small inference check that can use provider credit.
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const data = Object.fromEntries(new FormData(form));
          if (await perform("add", data, "Connection verified.")) form.reset();
        }}
      >
        <div className="form-grid">
          <label>
            Connection name
            <input name="name" placeholder="e.g. Personal API" maxLength={80} required />
          </label>
          <label>
            Provider
            <select name="kind">
              {apiKeyProviders.map((kind) => <option key={kind} value={kind}>{providerNames[kind]}</option>)}
            </select>
          </label>
        </div>
        <label>
          API key
          <input name="key" type="password" required autoComplete="off" />
        </label>
        <button className="btn secondary" disabled={busy}>
          <KeyRound />
          {busy ? "Checking…" : "Verify and save"}
        </button>
      </form>
      <h3>Sign in with ChatGPT</h3>
      <p className="help">{plan.reason}</p>
      {plan.setupUrl ? (
        <a className="btn secondary" href={plan.setupUrl}>Open Kotoba on 127.0.0.1</a>
      ) : (
        <form method="post" action="/api/oauth/start">
          <button className="btn secondary" disabled={!plan.available || busy} data-oai-siwc-button="true">
            Continue with ChatGPT
          </button>
        </form>
      )}
      {connections.some((c) => c.kind === "chatgpt") && (
        <a className="textbtn" href="https://chatgpt.com/settings/usage" rel="noreferrer">
          Manage ChatGPT usage
        </a>
      )}
      <InlineError>{error}</InlineError>
      <Decision
        open={!!confirm}
        onOpenChange={(v) => {
          if (!v) setConfirm(null);
        }}
        title={confirm?.action === "remove" ? "Remove this connection?" : "Disconnect this provider?"}
        description="kotoba will erase the saved credential. You can connect again in Settings."
        confirm={confirm?.action === "remove" ? "Remove" : "Disconnect"}
        danger
        onConfirm={() => {
          if (confirm) void perform(confirm.action, { id: confirm.id }, "Connection updated.");
        }}
      />
    </section>
  );
}
