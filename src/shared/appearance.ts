import { act } from "./client";
import type { Settings } from "./types";

type Theme = Settings["theme"];

let savingTheme = false;
let activeReveal: ViewTransition | undefined;

export function getTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function subscribeToTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

export async function changeTheme(button: HTMLButtonElement, signedIn: boolean, target?: Theme) {
  const current = getTheme();
  const next = target ?? (current === "dark" ? "light" : "dark");
  if (savingTheme || next === current) return false;

  savingTheme = true;
  try {
    if (signedIn) await act("preferences", { theme: next });
    else localStorage.setItem("kotoba-appearance", next);

    await revealTheme(next, button);
    return true;
  } finally {
    savingTheme = false;
  }
}

function revealTheme(theme: Theme, button: HTMLButtonElement) {
  const root = document.documentElement;
  const apply = () => {
    root.dataset.theme = theme;
  };

  activeReveal?.skipTransition();
  if (!document.startViewTransition || !button.isConnected || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    apply();
    return;
  }

  const { left, top, width, height } = button.getBoundingClientRect();
  const x = left + width / 2;
  const y = top + height / 2;
  const radius = Math.hypot(Math.max(x, root.clientWidth - x), Math.max(y, root.clientHeight - y));
  root.style.setProperty("--theme-reveal-origin", `${x}px ${y}px`);
  root.style.setProperty("--theme-reveal-radius", `${Math.ceil(radius) + 1}px`);
  root.classList.add("theme-reveal");

  const reveal = document.startViewTransition(apply);
  activeReveal = reveal;
  void reveal.ready.catch(() => {});
  const cleanup = () => {
    if (activeReveal !== reveal) return;
    activeReveal = undefined;
    root.classList.remove("theme-reveal");
    root.style.removeProperty("--theme-reveal-origin");
    root.style.removeProperty("--theme-reveal-radius");
  };
  void reveal.finished.then(cleanup, cleanup);
  return reveal.updateCallbackDone;
}
