import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { ConversationSetup } from "@/components/conversation-setup";
import { hasVoiceConnection } from "@/src/providers/voice";
import { hasConversationConnection } from "@/src/server/conversation";
import { requireUser } from "@/src/server/session";

export const metadata = { title: "New conversation" };

export default async function NewConversation({ searchParams }: PageProps<"/conversation/new">) {
  const { id } = await requireUser();
  const mode = (await searchParams).mode === "speak" ? "speak" : "type";
  return (
    <div className="page-wrap narrow chat-entry">
      <div className="page-heading">
        <Link className="backlink" href={mode === "speak" ? "/conversation?mode=speak" : "/conversation"}>
          <ChevronLeft size={17} /> {mode === "speak" ? "Speak" : "Conversation"}
        </Link>
        <h1>{mode === "speak" ? "New speaking conversation" : "New conversation"}</h1>
      </div>
      <ConversationSetup mode={mode} connected={hasConversationConnection(id)} voiceConnections={{
        google: mode === "speak" && hasVoiceConnection(id, "google"),
        openai: mode === "speak" && hasVoiceConnection(id, "openai"),
      }} />
    </div>
  );
}
