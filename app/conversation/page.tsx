import Link from "next/link";
import { ChevronLeft, ChevronRight, MessageCircle, Plus } from "lucide-react";
import { ConnectAI, ConnectVoice } from "@/components/conversation-connection";
import { Level } from "@/components/overview";
import { hasVoiceConnection } from "@/src/providers/voice";
import { hasConversationConnection, listConversations } from "@/src/server/conversation";
import { requireUser } from "@/src/server/session";

export const metadata = { title: "Conversation" };

export default async function ConversationIndex({ searchParams }: PageProps<"/conversation">) {
  const { id } = await requireUser();
  const mode = (await searchParams).mode === "speak" ? "speak" : "type";
  const [latest, ...older] = listConversations(id, mode);
  const connected = hasConversationConnection(id);
  return (
    <div className="page-wrap narrow chat-entry">
      <div className="page-heading">
        <Link className="backlink" href="/"><ChevronLeft size={17} /> Overview</Link>
        <h1>{mode === "speak" ? "Speak" : "Conversation"}</h1>
      </div>
      <section className="panel chat-picker" aria-label="Conversation options">
        <div className="mode-choices">
          {latest ? (
            <Link href={`/conversation/${latest.id}`} prefetch={false}>
              <MessageCircle aria-hidden="true" />
              <strong>Continue chat</strong>
              <span>{latest.topic} · {latest.difficulty}</span>
            </Link>
          ) : (
            <button type="button" disabled>
              <MessageCircle aria-hidden="true" />
              <strong>Continue chat</strong>
              <span>Start a conversation to save your first chat.</span>
            </button>
          )}
          <Link href={mode === "speak" ? "/conversation/new?mode=speak" : "/conversation/new"}>
            <Plus aria-hidden="true" />
            <strong>New conversation</strong>
            <span>Choose a topic, a level, and who starts.</span>
          </Link>
        </div>
        {!connected && <ConnectAI />}
        {mode === "speak" && !hasVoiceConnection(id) && !hasVoiceConnection(id, "openai") && <ConnectVoice />}
      </section>
      {older.length > 0 && (
        <section>
          <div className="section-heading"><h2>Earlier conversations</h2></div>
          <ul className="deck-list chat-saved">
            {older.map(({ id, topic, difficulty }) => (
              <li key={id}>
                <Link href={`/conversation/${id}`} prefetch={false}>
                  <span>{topic}</span><Level level={difficulty} /><ChevronRight aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
