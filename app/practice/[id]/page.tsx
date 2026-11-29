import { requireUser } from "@/src/server/session";
import { ownedDeck } from "@/src/server/decks";
import { Practice } from "@/components/practice";
import { notFound } from "next/navigation";
export const metadata = { title: "Practice" };
export default async function PracticePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser(),
    { id } = await params;
  try {
    ownedDeck(user.id, id);
  } catch {
    notFound();
  }
  return <Practice key={id} id={id} owner={user.id} />;
}
