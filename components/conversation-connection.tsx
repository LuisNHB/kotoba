import Link from "next/link";

export function ConnectAI() {
  return (
    <p className="help">
      <Link href="/settings#connections" className="textbtn">Connect AI</Link> to send messages.
    </p>
  );
}
