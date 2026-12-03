"use client";
import { useCallback, useState, useSyncExternalStore, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { BookCheck, Cloud, Moon, Sun } from "lucide-react";
import type { PublicConnection } from "@/src/providers/types";
import type { Mode } from "@/src/content/types";
import type { Settings as UserSettings } from "@/src/shared/types";
import { changeTheme, getTheme, subscribeToTheme } from "@/src/shared/appearance";
import { act, errorText } from "@/src/shared/client";
import { Connections } from "./connections";
import { InlineError } from "./ui/feedback";
export function SettingsPanel({
  initial,
  initialConnections,
  planAvailable,
  planNotice,
  children,
}: {
  initial: UserSettings;
  initialConnections: PublicConnection[];
  planAvailable: boolean;
  planNotice?: string;
  children: ReactNode;
}) {
  const [user, setUser] = useState(initial),
    [connections, setConnections] = useState(initialConnections),
    [error, setError] = useState("");
  const router = useRouter();
  const theme = useSyncExternalStore(subscribeToTheme, getTheme, () => initial.theme);
  const ready = connections.filter((c) => c.enabled && c.status === "ready");
  const prefs = useCallback(
    async (patch: object) => {
      setError("");
      const next = await act<UserSettings>("preferences", patch);
      setUser(next);
      router.refresh();
    },
    [router],
  );
  async function selectTheme(next: UserSettings["theme"], button: HTMLButtonElement) {
    setError("");
    try {
      if (await changeTheme(button, true, next)) router.refresh();
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function select(mode: Mode) {
    if (mode === "external" && !ready.length) {
      document.querySelector("#connections")?.scrollIntoView();
      return;
    }
    await prefs({ mode });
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
            ["teaching", "Grading instructions"],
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
            onChange={() => router.refresh()}
            planAvailable={planAvailable}
            planNotice={planNotice}
          />
          {children}
          <section className="panel setting" id="appearance">
            <h2>Appearance</h2>
            <div className="actions">
              {(["light", "dark"] as const).map((t) => (
                <button
                  key={t}
                  aria-pressed={theme === t}
                  className="btn secondary"
                  onClick={(event) => selectTheme(t, event.currentTarget)}
                >
                  {t === "light" ? <Sun /> : <Moon />}
                  {t === "light" ? "Light" : "Dark"}
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
