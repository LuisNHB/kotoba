import { notFound } from "next/navigation";
import { Conversation } from "@/components/conversation";
import { hasConversationConnection, readConversation } from "@/src/server/conversation";
import { requireUser } from "@/src/server/session";

export const metadata = { title: "Japanese conversation" };

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const chat = readConversation(user.id, id);
  if (!chat) notFound();
  return <Conversation key={id} initial={chat} connected={hasConversationConnection(user.id)} />;
}
