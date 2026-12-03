import Link from "next/link";
import { LibraryBig } from "lucide-react";
import { getSession } from "@/src/server/session";
import { catalogue, history } from "@/src/server/decks";
import { Auth } from "@/components/auth";
import { ConversationFeature, Feature, EmptyDecks, DeckRows } from "@/components/overview";
import { Progress } from "@/components/progress";
import { Onboarding } from "@/components/onboarding";
export default async function Home({ searchParams }: { searchParams: Promise<{ register?: string }> }) {
  const session = await getSession();
  if (!session) return <Auth registering={(await searchParams).register === "1"} />;
  const { user, activeDeck } = session,
    decks = catalogue(user.id);
  const deck = decks.find((d) => d.id === activeDeck) ?? decks.find((d) => d.completed < d.total) ?? decks[0];
  return (
    <div className="page-wrap">
      <div className="page-heading">
        <div className="eyebrow">Overview</div>
        <h1>Your practice</h1>
      </div>
      <div className="overview-features">
        {deck ? <Feature deck={deck} /> : <EmptyDecks />}
        <ConversationFeature />
      </div>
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
