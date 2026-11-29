"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Sun, Moon, LogOut, LockKeyhole } from "lucide-react";
import { toast } from "sonner";
import { Wordmark } from "./brand";
import { act, errorText } from "@/src/shared/client";
import type { Settings } from "@/src/shared/types";
import { Decision, notify } from "./ui/feedback";
import { localModelChange } from "@/src/local/model";

export function SiteHeader({ user }: { user: Settings | null }) {
  const path = usePathname(),
    router = useRouter();
  const practice = path.startsWith("/practice/");
  async function theme() {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    try {
      if (user) await act("preferences", { theme: next });
      else localStorage.setItem("kotoba-appearance", next);
      document.documentElement.dataset.theme = next;
      router.refresh();
    } catch (e) {
      notify(errorText(e));
    }
  }
  async function logout() {
    try {
      await act("logout");
      const channel = new BroadcastChannel("kotoba-account");
      channel.postMessage("logout");
      channel.close();
      await (await import("@/src/local")).clearLocalSession();
      location.replace(new URL("/", window.location.origin).href);
    } catch (e) {
      notify(errorText(e));
    }
  }
  return (
    <header className="site-header">
      <div className="header-inner">
        <Wordmark />
        {user && (
          <nav aria-label="Main navigation">
            {[
              ["/", "Overview"],
              ["/decks", "Decks"],
              ["/progress", "Progress"],
              ["/settings", "Settings"],
            ].map(([href, label]) => (
              <Link
                key={href}
                href={href}
                aria-current={
                  path === href || (href !== "/" && path.startsWith(href + "/")) ? "page" : undefined
                }
              >
                {label}
              </Link>
            ))}
          </nav>
        )}
        <div className="header-tools">
          {!user && (
            <span className="private">
              <LockKeyhole size={14} />
              Private study space
            </span>
          )}
          <button
            className="iconbtn themebtn"
            type="button"
            aria-label="Toggle light or dark theme"
            onClick={theme}
          >
            <Moon className="day-icon" />
            <Sun className="night-icon" />
          </button>
          {user && (
            <>
              <span title={user.username} className="avatar">
                {user.username.slice(0, 1).toUpperCase()}
              </span>
              <button
                className="iconbtn"
                type="button"
                title="Sign out"
                aria-label="Sign out"
                onClick={logout}
              >
                <LogOut />
              </button>
            </>
          )}
        </div>
        {practice && <span className="sr-only">Practice session</span>}
      </div>
    </header>
  );
}
export function LocalWatcher({ user }: { user: Settings }) {
  const [missing, setMissing] = useState(false);
  const router = useRouter();
  useEffect(() => {
    const channel = new BroadcastChannel("kotoba-account");
    channel.onmessage = () => {
      void import("@/src/local").then((m) => m.clearLocalSession()).finally(() => location.reload());
    };
    return () => channel.close();
  }, []);
  useEffect(() => {
    if (user.mode !== "local") return;
    let live = true;
    let checkId = 0;
    const toastId = "local-unavailable-" + user.id;
    const check = () => {
      const id = ++checkId;
      void import("@/src/local")
        .then(async (m) => {
          const status = await m.getLocalStatus(user.id);
          if (!live || id !== checkId) return;
          const evicted = status.missing && status.supported;
          setMissing(evicted && !status.ignored);
          if ((status.cached && status.consented && status.supported) || evicted) {
            toast.dismiss(toastId);
            return;
          }
          const reason = status.reason ?? "Set up the local model in Settings.";
          toast.error("Using No AI on this device. " + reason, { id: toastId, duration: 10_000 });
        })
        .catch((e) => {
          if (live && id === checkId) {
            toast.error("Using No AI on this device. " + errorText(e), { id: toastId });
          }
        });
    };
    function onStorage(event: StorageEvent) {
      if (event.key === null || event.key.startsWith("kotoba:model:")) check();
    }
    check();
    window.addEventListener(localModelChange, check);
    window.addEventListener("storage", onStorage);
    return () => {
      live = false;
      window.removeEventListener(localModelChange, check);
      window.removeEventListener("storage", onStorage);
      toast.dismiss(toastId);
    };
  }, [user.id, user.mode]);
  return (
    <Decision
      open={user.mode === "local" && missing}
      title="Download the local model again?"
      description="This browser no longer has the selected Qwen model. This device will use No AI until the model is available. Downloading it again uses 2.89 GB."
      cancel="Ignore"
      confirm="Download again"
      onOpenChange={(open) => {
        setMissing(open);
        if (!open) void import("@/src/local").then((m) => m.ignoreMissingLocal(user.id));
      }}
      onConfirm={() => {
        setMissing(false);
        sessionStorage.setItem("kotoba:confirmed-download:" + user.id, "yes");
        router.push("/settings#local-model");
        window.dispatchEvent(new Event("kotoba-download"));
      }}
    />
  );
}
