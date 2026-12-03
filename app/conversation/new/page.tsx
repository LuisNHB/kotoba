import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { ConversationSetup } from "@/components/conversation-setup";
import { hasConversationConnection } from "@/src/server/conversation";
import { requireUser } from "@/src/server/session";

export const metadata = { title: "New conversation" };

export default async function NewConversation() {
  const { id } = await requireUser();
  return (
    <div className="page-wrap narrow chat-entry">
      <div className="page-heading">
        <Link className="backlink" href="/conversation"><ChevronLeft size={17} /> Conversation</Link>
        <h1>New conversation</h1>
      </div>
      <ConversationSetup connected={hasConversationConnection(id)} />
    </div>
  );
}
