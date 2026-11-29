import { requireUser } from "@/src/server/session";
import { catalogue, history } from "@/src/server/decks";
import { Progress } from "@/components/progress";
import { Meter } from "@/components/overview";
export const metadata = { title: "Progress" };
export default async function ProgressPage() {
  const user = await requireUser(),
    decks = catalogue(user.id);
  return (
    <div className="page-wrap">
      <div className="page-heading">
        <h1>Your progress</h1>
      </div>
      <Progress decks={decks} days={history(user.id)} />
      <section className="panel">
        <h2>By deck</h2>
        {decks.map((d) => (
          <div className="stat-row" key={d.id}>
            <strong>{d.name}</strong>
            <span>
              {d.completed}/{d.total} completed
            </span>
            <Meter done={d.completed} total={d.total} />
            <span>
              {d.attempted
                ? Math.round((100 * d.firstCorrect) / d.attempted) + "% first-try accuracy"
                : "No graded attempts"}
            </span>
          </div>
        ))}
        {!decks.length && <p>Create a deck to start tracking practice.</p>}
      </section>
    </div>
  );
}
