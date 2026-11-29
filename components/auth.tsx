"use client";
import { useState } from "react";
import { BookOpen, Eye, EyeOff, KeyRound, LockKeyhole } from "lucide-react";
import { act, errorText } from "@/src/shared/client";
import { Button } from "./ui/button";
import { InlineError } from "./ui/feedback";
import Image from "next/image";
export function Auth({ registering = false }: { registering?: boolean }) {
  const [join, setJoin] = useState(registering),
    [visible, setVisible] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const data = Object.fromEntries(new FormData(e.currentTarget));
    const token = new URLSearchParams(window.location.hash.slice(1)).get("invite");
    try {
      await act(join ? "register" : "login", { ...data, invite: token || data.invite });
      const channel = new BroadcastChannel("kotoba-account");
      channel.postMessage("account-changed");
      channel.close();
      location.replace("/");
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  return (
    <div className="auth-page">
      <div className="auth-spread">
        <figure className="print">
          <Image
            src="/fuji-at-dawn.webp"
            alt="Woodblock-style print of Mount Fuji across a lake at dawn, framed by a pine tree."
            fill
            sizes="(max-width: 740px) 95vw, 48vw"
            fetchPriority="high"
          />
          <figcaption>
            <span lang="ja">富士山</span>
            <span>Mount Fuji at dawn</span>
          </figcaption>
        </figure>
        <section className="auth-panel">
          <div className="section-icon">
            <BookOpen size={21} />
          </div>
          <h1>{join ? "Join your study space" : "Welcome back."}</h1>
          <p className="lead">
            {join
              ? "Use an invitation from your site owner to create your account."
              : "Sign in to your Japanese practice space."}
          </p>
          <form onSubmit={submit} key={String(join)} method="post" action="/api/action">
            <label>
              Username
              <input
                autoComplete="username"
                name="username"
                required
                maxLength={40}
                placeholder="Your username"
              />
            </label>
            <label>
              Password
              <span className="input-wrap">
                <input
                  autoComplete={join ? "new-password" : "current-password"}
                  name="password"
                  type={visible ? "text" : "password"}
                  required
                  minLength={join ? 12 : 1}
                  maxLength={256}
                  placeholder={join ? "At least 12 characters" : "Your password"}
                />
                <button
                  type="button"
                  className="iconbtn"
                  onClick={() => setVisible(!visible)}
                  aria-label={visible ? "Hide password" : "Show password"}
                >
                  {visible ? <EyeOff /> : <Eye />}
                </button>
              </span>
            </label>
            {join && !registering && (
              <label>
                Invitation code
                <input name="invite" required autoComplete="off" />
              </label>
            )}
            <InlineError>{error}</InlineError>
            <Button className="wide" disabled={busy}>
              {busy ? "Please wait…" : join ? "Create account" : "Sign in"}
            </Button>
          </form>
          <div className="auth-switch">
            {join ? <KeyRound size={15} /> : <LockKeyhole size={15} />}
            <span>{join ? "Already have an account?" : "Have an invitation?"}</span>
            <button
              className="textbtn"
              onClick={() => {
                setJoin(!join);
                setError("");
              }}
            >
              {join ? "Sign in" : "Create an account"}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
