import { requireUser } from "@/src/server/session";
import { listConnections } from "@/src/providers/store";
import { gradingInstructions } from "@/src/content/prompts";
import { gradingSchema } from "@/src/content/schemas";
import { SettingsPanel } from "@/components/settings";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const user = await requireUser();
  return (
    <SettingsPanel initial={user} initialConnections={listConnections(user.id)}>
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
