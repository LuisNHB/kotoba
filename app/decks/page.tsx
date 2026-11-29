import { requireUser } from "@/src/server/session";
import { catalogue } from "@/src/server/decks";
import { DeckRows } from "@/components/overview";
import { DeckTools } from "@/components/deck-tools";
export const metadata = { title: "Decks" };
export default async function Decks({ searchParams }: { searchParams: Promise<{ import?: string }> }) {
  const user = await requireUser(),
    decks = catalogue(user.id);
  return (
    <div className="page-wrap">
      <div className="page-heading">
        <h1>Your decks</h1>
        <p>
          {decks.length
            ? decks.length + " " + (decks.length === 1 ? "deck" : "decks") + " in your library"
            : "Your deck shelf is empty."}
        </p>
      </div>
      <DeckTools showImport={(await searchParams).import === "1"} />
      {decks.length > 0 && <DeckRows decks={decks} />}
    </div>
  );
}
