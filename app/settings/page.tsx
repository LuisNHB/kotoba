import { headers } from "next/headers";
import { requireUser } from "@/src/server/session";
import { listConnections } from "@/src/providers/store";
import { planBrowserOrigin } from "@/src/providers/plan-config";
import { gradingInstructions } from "@/src/content/prompts";
import { gradingSchema } from "@/src/content/schemas";
import { SettingsPanel } from "@/components/settings";

export const metadata = { title: "Settings" };

const notices = {
  connected: "ChatGPT connected and selected for grading.",
  unavailable: "Could not start ChatGPT sign-in. Try again.",
  expired: "ChatGPT sign-in expired. Start again.",
  denied: "ChatGPT did not grant access to your plan.",
  failed: "Could not verify the ChatGPT connection. Try again.",
} as const;

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const user = await requireUser();
  const planAvailable = !!planBrowserOrigin((await headers()).get("host"));
  const { connection } = await searchParams;
  const notice = typeof connection === "string" && Object.hasOwn(notices, connection)
    ? notices[connection as keyof typeof notices]
    : undefined;
  return (
    <SettingsPanel initial={user} initialConnections={listConnections(user.id)} planAvailable={planAvailable} planNotice={notice}>
      <section className="panel setting" id="teaching">
        <h2>Grading instructions</h2>
        <details>
          <summary>External grading output contract</summary>
          <p className="prewrap">{gradingInstructions}</p>
          <pre>{JSON.stringify(gradingSchema, null, 2)}</pre>
        </details>
      </section>
    </SettingsPanel>
  );
}
