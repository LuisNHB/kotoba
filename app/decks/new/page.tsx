import { requireUser } from "@/src/server/session";
import { Editor } from "@/components/editor";
export const metadata = { title: "Create deck" };
export default async function NewDeck() {
  await requireUser();
  return <Editor />;
}
