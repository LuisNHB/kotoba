"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, type MouseEvent } from "react";
import { Sun, Moon, LogOut, LockKeyhole } from "lucide-react";
import { Wordmark } from "./brand";
import { changeTheme } from "@/src/shared/appearance";
import { act, errorText } from "@/src/shared/client";
import type { Settings } from "@/src/shared/types";
import { notify } from "./ui/feedback";

export function SiteHeader({ user }: { user: Settings | null }) {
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
