import { notFound } from "next/navigation";
import { requireUser } from "@/src/server/session";
import { readDeck } from "@/src/server/decks";
import { Editor } from "@/components/editor";
export const metadata = { title: "Deck editor" };
export default async function DeckPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  let deck;
  try {
    deck = readDeck(user.id, (await params).id);
  } catch {
    notFound();
  }
  return <Editor initial={deck} key={deck.id} />;
}
