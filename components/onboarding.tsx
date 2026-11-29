"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BookCheck, Cloud, Laptop } from "lucide-react";
import { act, errorText } from "@/src/shared/client";
import { InlineError } from "./ui/feedback";

export function Onboarding() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function continueWithoutAI() {
    setSaving(true);
    try {
      await act("preferences", { mode: "none" });
      router.refresh();
    } catch (error) {
      setError(errorText(error));
      setSaving(false);
    }
  }
  return (
    <section className="onboarding panel">
      <h2>How would you like to practise?</h2>
      <div className="mode-choices">
        <button disabled={saving} onClick={continueWithoutAI}>
          <BookCheck />
          <strong>Continue without AI</strong>
          <span>Match your answers with the deck’s saved translations.</span>
        </button>
        <Link href="/settings#connections">
          <Cloud />
          <strong>Connect an external AI</strong>
          <span>Send the current exercise and teaching instructions to your provider.</span>
        </Link>
        <Link href="/settings#local-model">
          <Laptop />
          <strong>Download a local model</strong>
          <span>Grade on this device. Your account saves progress on this site.</span>
        </Link>
      </div>
      <InlineError>{error}</InlineError>
    </section>
  );
}
