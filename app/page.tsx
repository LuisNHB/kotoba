import Link from "next/link";
import { LibraryBig } from "lucide-react";
import { getSession } from "@/src/server/session";
import { catalogue, history } from "@/src/server/decks";
import { sqlite } from "@/src/server/db";
import { Auth } from "@/components/auth";
import { Feature, EmptyDecks, DeckRows } from "@/components/overview";
import { Progress } from "@/components/progress";
import { Onboarding } from "@/components/onboarding";
export default async function Home({ searchParams }: { searchParams: Promise<{ register?: string }> }) {
  const session = await getSession();
  if (!session) return <Auth registering={(await searchParams).register === "1"} />;
  const { user } = session,
    decks = catalogue(user.id);
  const active = (
    sqlite.prepare("SELECT active_deck FROM users WHERE id=?").get(user.id) as { active_deck: string | null }
  ).active_deck;
  const deck = decks.find((d) => d.id === active) ?? decks.find((d) => d.completed < d.total) ?? decks[0];
  return (
    <div className="page-wrap">
      <div className="page-heading">
        <div className="eyebrow">Overview</div>
        <h1>Your practice</h1>
      </div>
      {deck ? <Feature deck={deck} /> : <EmptyDecks />}
      {!user.onboarded && <Onboarding />}
      <Progress decks={decks} days={history(user.id)} compact />
      {decks.length > 0 && (
        <section>
          <div className="section-heading">
            <div className="icon-title">
              <LibraryBig />
              <h2>Your decks</h2>
            </div>
            <Link className="textbtn" href="/decks">
              Manage decks
            </Link>
          </div>
          <DeckRows decks={decks} />
        </section>
      )}
    </div>
  );
}
