"use client";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type MouseEvent } from "react";
import { Sun, Moon, LogOut, LockKeyhole } from "lucide-react";
import { Wordmark } from "./brand";
import { changeTheme } from "@/src/shared/appearance";
import { act, errorText } from "@/src/shared/client";
import type { Settings } from "@/src/shared/types";
import { notify } from "./ui/feedback";

const mainNavigation = [
  ["/", "Overview"],
  ["/decks", "Decks"],
  ["/progress", "Progress"],
  ["/settings", "Settings"],
] as const;

function NavigationPending() {
  const { pending } = useLinkStatus();
  return pending ? <span className="nav-pending" aria-hidden="true" /> : null;
}

export function SiteHeader({ user }: { user: Pick<Settings, "id" | "username"> | null }) {
  const path = usePathname(),
    router = useRouter();
  const practice = path.startsWith("/practice/");
  const accountId = user?.id;
  useEffect(() => {
    if (!accountId) return;
    const channel = new BroadcastChannel("kotoba-account");
    channel.onmessage = () => location.reload();
    return () => channel.close();
  }, [accountId]);
  useEffect(() => {
    if (process.env.NODE_ENV !== "development" || !accountId) return;
    const request = new AbortController();
    const warmNavigation = () => {
      // Next disables link prefetching in development. Warm its route compiler with ordinary GETs.
      for (const [href] of mainNavigation) {
        if (href === location.pathname) continue;
        void fetch(href, { cache: "no-store", priority: "low", signal: request.signal })
          .then((response) => response.arrayBuffer())
          .catch(() => undefined);
      }
    };
    const idle = typeof window.requestIdleCallback === "function";
    const task = idle
      ? window.requestIdleCallback(warmNavigation, { timeout: 500 })
      : window.setTimeout(warmNavigation, 0);
    return () => {
      if (idle) window.cancelIdleCallback(task);
      else window.clearTimeout(task);
      request.abort();
    };
  }, [accountId]);
  async function theme(event: MouseEvent<HTMLButtonElement>) {
    try {
      const changed = await changeTheme(event.currentTarget, !!user);
      if (changed && user) router.refresh();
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
            {mainNavigation.map(([href, label]) => (
              <Link
                key={href}
                href={href}
                aria-current={
                  path === href || (href !== "/" && path.startsWith(href + "/")) ? "page" : undefined
                }
              >
                {label}
                <NavigationPending />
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
