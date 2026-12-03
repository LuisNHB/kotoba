import Link from "next/link";
import type { SpeechProvider } from "@/src/shared/types";

export function ConnectAI() {
  return (
    <p className="help">
      <Link href="/settings#connections" className="textbtn">Connect AI</Link> to send messages.
    </p>
  );
}

export function ConnectVoice({ provider = "google", recording = false }: {
  provider?: SpeechProvider;
  recording?: boolean;
} = {}) {
  if (provider === "openai") {
    return (
      <p className="help">
        <Link href="/settings#connections" className="textbtn">Add or enable an OpenAI API key</Link> for reply audio.
        {" "}ChatGPT sign-in covers text replies.
      </p>
    );
  }
  return (
    <p className="help">
      <Link href="/settings#connections" className="textbtn">Enable a Gemini API connection</Link>
      {" "}{recording ? "to transcribe recordings." : "for recording and playback."}
    </p>
  );
}
