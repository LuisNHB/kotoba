import { requireUser } from "@/src/server/session";
import { listConnections } from "@/src/providers";
import { Generator } from "@/components/generator";
export const metadata = { title: "Generate deck" };
export default async function Generate() {
  const user = await requireUser();
  return <Generator connections={listConnections(user.id)} />;
}
