import Link from "next/link";
export default function Missing() {
  return (
    <section className="empty">
      <h1>Page unavailable</h1>
      <p>This page may have been removed or belongs to a different account.</p>
      <Link href="/" className="btn secondary">
        Return to overview
      </Link>
    </section>
  );
}
