"use client";
import { useEffect, useId, useState } from "react";
import { Activity, BookCheck, Crosshair } from "lucide-react";
import type { DayCount, DeckSummary } from "@/src/shared/types";
function dateKey(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
export function Progress({
  decks,
  days,
  compact = false,
}: {
  decks: DeckSummary[];
  days: DayCount[];
  compact?: boolean;
}) {
  const [id, setId] = useState("all"),
    [today, setToday] = useState<Date | null>(null),
    gradient = useId();
  useEffect(() => {
    const timer = setTimeout(() => setToday(new Date()), 0);
    return () => clearTimeout(timer);
  }, []);
  const subset = id === "all" ? decks : decks.filter((d) => d.id === id);
  const total = subset.reduce((a, d) => a + d.total, 0),
    done = subset.reduce((a, d) => a + d.completed, 0),
    first = subset.reduce((a, d) => a + d.firstCorrect, 0),
    attempted = subset.reduce((a, d) => a + d.attempted, 0);
  const data = id === "all" ? days : days.filter((d) => d.deckId === id);
  const dates: Date[] = today
    ? Array.from(
        { length: 28 },
        (_, i) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - 27 + i),
      )
    : [];
  const values = dates.map((d) => data.reduce((s, row) => (row.day <= dateKey(d) ? s + row.count : s), 0)),
    max = Math.max(...values, 1);
  const coords = values.map((v, i) => [4 + (i * 592) / 27, 75 - (v / max) * 65]);
  const line = coords.map((p) => p.join(",")).join(" ");
  return (
    <section className="progress-panel panel">
      <div className="section-heading">
        <div className="icon-title">
          <Activity />
          <h2>{compact ? "Practice progress" : "Progress over time"}</h2>
        </div>
        <label className="selectlabel">
          <span className="sr-only">Progress deck</span>
          <select value={id} onChange={(e) => setId(e.target.value)}>
            <option value="all">All decks</option>
            {decks.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="progress-layout">
        <div className="numbers">
          <div>
            <BookCheck />
            <div>
              <strong>
                {done}
                <small> / {total}</small>
              </strong>
              <span>Sentences completed</span>
            </div>
          </div>
          <div>
            <Crosshair />
            <div>
              <strong>{attempted ? Math.round((100 * first) / attempted) + "%" : "—"}</strong>
              <span>First-try accuracy</span>
            </div>
          </div>
        </div>
        <div className="chart">
          <div className="chart-caption">
            <span>
              <i />
              Cumulative completions
            </span>
            <span>Last 28 days</span>
          </div>
          <svg
            viewBox="0 0 600 82"
            preserveAspectRatio="none"
            role="img"
            aria-label={`Cumulative completions over the last 28 days, ending at ${done}.`}
          >
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--pink)" stopOpacity=".19" />
                <stop offset="100%" stopColor="var(--pink)" stopOpacity="0" />
              </linearGradient>
            </defs>
            {[10, 42, 75].map((y) => (
              <line key={y} x1="0" y1={y} x2="600" y2={y} stroke="var(--line)" strokeDasharray="3 5" />
            ))}
            {coords.length > 0 && (
              <>
                <polygon points={`4,76 ${line} 596,76`} fill={`url(#${gradient})`} />
                <polyline
                  points={line}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="2.5"
                  vectorEffect="non-scaling-stroke"
                />
              </>
            )}
          </svg>
          <div className="axis">
            {dates
              .filter((_, i) => [0, 9, 18, 27].includes(i))
              .map((d) => (
                <span key={dateKey(d)}>
                  {d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                </span>
              ))}
          </div>
          {!attempted && <p className="chart-note">Your first graded sentence starts your history.</p>}
        </div>
      </div>
    </section>
  );
}
