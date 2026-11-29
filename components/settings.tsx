"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { BookCheck, Cloud, Laptop, Moon, Sun } from "lucide-react";
import Link from "next/link";
import type { PublicConnection } from "@/src/providers/types";
import type { Mode } from "@/src/content/types";
import { fixedInstructions } from "@/src/content/prompts";
import { gradingSchema } from "@/src/content/schemas";
import type { Settings as UserSettings, DeckSummary } from "@/src/shared/types";
import { act, errorText } from "@/src/shared/client";
import { Connections } from "./connections";
import { LocalSettings } from "./local-settings";
import { Decision, InlineError, notify } from "./ui/feedback";
import { DeckTools } from "./deck-tools";
export function SettingsPanel({
  initial,
  initialConnections,
  plan,
  decks,
  outcome,
}: {
  initial: UserSettings;
  initialConnections: PublicConnection[];
  plan: { available: boolean; reason: string };
  decks: DeckSummary[];
  outcome?: string;
}) {
  const [user, setUser] = useState(initial),
    [connections, setConnections] = useState(initialConnections),
    [text, setText] = useState(initial.teaching),
    [error, setError] = useState(""),
    [reset, setReset] = useState(false),
    [saving, setSaving] = useState(false);
  const router = useRouter();
  const ready = connections.filter((c) => c.enabled && c.status === "ready");
  useEffect(() => {
    const messages: Record<string, string> = {
      connected: "ChatGPT connection verified.",
      denied: "Authorization was declined.",
      expired: "Authorization expired. Connect again.",
      failed: "ChatGPT authorization failed. Check your plan and registration.",
      unavailable: "Plan authorization is unavailable.",
    };
    if (outcome && Object.hasOwn(messages, outcome)) notify(messages[outcome], "authorization");
  }, [outcome]);
  const prefs = useCallback(
    async (patch: object) => {
      setError("");
      const next = await act<UserSettings>("preferences", patch);
      setUser(next);
      document.documentElement.dataset.theme = next.theme;
      router.refresh();
    },
    [router],
  );
  const selectLocal = useCallback(() => prefs({ mode: "local" }), [prefs]);
  async function select(mode: Mode) {
    if (mode === "local") {
      const local = await (await import("@/src/local")).getLocalStatus(user.id);
      if (!local.cached || !local.consented || !local.supported) {
        document.querySelector("#local-model")?.scrollIntoView();
        return;
      }
    }
    if (mode === "external" && !ready.length) {
      document.querySelector("#connections")?.scrollIntoView();
      return;
    }
    await prefs({ mode });
  }
  async function save(value: string | null) {
    setSaving(true);
    setError("");
    try {
      const next = await act<UserSettings>("teaching", { text: value });
      setUser(next);
      setText(next.teaching);
      router.refresh();
      notify(value === null ? "Default teaching instructions restored." : "Teaching instructions saved.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="page-wrap">
      <div className="page-heading">
        <h1>Settings</h1>
      </div>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {[
            ["grading", "Grading mode"],
            ["connections", "External connections"],
            ["local-model", "Local model"],
            ["manage-decks", "Deck management"],
            ["teaching", "Teaching instructions"],
            ["appearance", "Appearance"],
          ].map(([id, name]) => (
            <a key={id} href={"#" + id}>
              {name}
            </a>
          ))}
        </nav>
        <div className="settings-body">
          <InlineError>{error}</InlineError>
          <section id="grading" className="panel setting">
            <h2>Grading mode</h2>
            <div className="mode-choices">
              {(
                [
                  { mode: "none", label: "No AI", icon: BookCheck, help: "Compare with saved answers." },
                  {
                    mode: "external",
                    label: "External AI",
                    icon: Cloud,
                    help: "Use your connected provider.",
                  },
                  { mode: "local", label: "Local AI", icon: Laptop, help: "Grade in this browser." },
                ] as const
              ).map((m) => (
                <button
                  key={m.mode}
                  aria-pressed={user.mode === m.mode}
                  onClick={() => select(m.mode).catch((e) => setError(errorText(e)))}
                >
                  <m.icon />
                  <strong>{m.label}</strong>
                  <span>{m.help}</span>
                </button>
              ))}
            </div>
            {ready.length > 0 && (
              <label>
                Preferred grading connection
                <select
                  value={ready.some((c) => c.id === user.selectedConnection) ? user.selectedConnection! : ""}
                  onChange={(e) =>
                    prefs({ selectedConnection: e.target.value || null }).catch((e) => setError(errorText(e)))
                  }
                >
                  <option value="">First enabled connection</option>
                  {ready.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · {c.model}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </section>
          <Connections
            connections={connections}
            setConnections={setConnections}
            plan={plan}
            onChange={() => router.refresh()}
          />
          <LocalSettings owner={user.id} selectMode={selectLocal} />
          <section id="manage-decks" className="panel setting">
            <h2>Deck management</h2>
            <DeckTools />
            <div className="settings-decks">
              {decks.map((d) => (
                <Link key={d.id} href={"/decks/" + d.id}>
                  {d.name}
                  <span>
                    {d.difficulty} · {d.total} sentences
                  </span>
                </Link>
              ))}
            </div>
          </section>
          <section className="panel setting" id="teaching">
            <h2>Teaching instructions</h2>
            <p>These instructions apply to your next AI-graded answer on every device.</p>
            <label>
              Editable teaching instructions
              <textarea rows={11} maxLength={8000} value={text} onChange={(e) => setText(e.target.value)} />
            </label>
            <div className="actions">
              <button className="btn primary" disabled={saving} onClick={() => save(text)}>
                Save instructions
              </button>
              <button className="btn secondary" disabled={saving} onClick={() => setReset(true)}>
                Reset to default
              </button>
            </div>
            <details>
              <summary>Fixed output contract</summary>
              <p className="prewrap">{fixedInstructions}</p>
              <pre>{JSON.stringify(gradingSchema, null, 2)}</pre>
            </details>
          </section>
          <section className="panel setting" id="appearance">
            <h2>Appearance</h2>
            <div className="actions">
              {(["light", "dark"] as const).map((t) => (
                <button
                  key={t}
                  aria-pressed={user.theme === t}
                  className="btn secondary"
                  onClick={() => prefs({ theme: t }).catch((e) => setError(errorText(e)))}
                >
                  {t === "light" ? <Sun /> : <Moon />}
                  {t === "light" ? "Light" : "Dark"}
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
      <Decision
        open={reset}
        onOpenChange={setReset}
        title="Restore default instructions?"
        description="This replaces the teaching instructions saved in your account."
        confirm="Reset instructions"
        onConfirm={() => save(null)}
      />
    </div>
  );
}
