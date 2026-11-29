"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Plus, Upload, Sparkles } from "lucide-react";
import { act, errorText } from "@/src/shared/client";
import { InlineError, notify } from "./ui/feedback";
export function DeckTools({ showImport = false }: { showImport?: boolean }) {
  const [open, setOpen] = useState(showImport),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null),
    router = useRouter();
  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error("Choose a file under 2 MiB.");
      let deck: unknown;
      try {
        deck = JSON.parse(await file.text());
      } catch {
        throw new Error("This file contains invalid JSON.");
      }
      const { id } = await act<{ id: string }>("deck.import", { deck });
      notify("Deck imported.");
      router.push("/decks/" + id);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      if (field.current) field.current.value = "";
    }
  }
  return (
    <div>
      <div className="actions">
        <Link href="/decks/new" className="btn primary">
          <Plus />
          Create deck
        </Link>
        <button className="btn secondary" onClick={() => setOpen(!open)} aria-expanded={open}>
          <Upload />
          Import JSON
        </button>
        <Link className="btn secondary" href="/decks/generate">
          <Sparkles />
          Generate deck
        </Link>
      </div>
      {open && (
        <div className="import-box">
          <label>
            Deck v1 JSON file
            <input
              ref={field}
              type="file"
              accept=".json,application/json"
              disabled={busy}
              onChange={(e) => upload(e.target.files?.[0])}
            />
          </label>
          <InlineError>{error}</InlineError>
        </div>
      )}
    </div>
  );
}
