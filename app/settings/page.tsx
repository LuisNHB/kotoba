import { requireUser } from "@/src/server/session";
import { catalogue } from "@/src/server/decks";
import { listConnections, getPlanAvailability } from "@/src/providers";
import { SettingsPanel } from "@/components/settings";
export const metadata = { title: "Settings" };
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ connection?: string }>;
}) {
  const user = await requireUser();
  return (
    <SettingsPanel
      initial={user}
      initialConnections={listConnections(user.id)}
      plan={getPlanAvailability()}
      decks={catalogue(user.id)}
      outcome={(await searchParams).connection}
    />
  );
}
