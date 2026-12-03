import { annotateAnswer } from "@/src/content/matching";
import type { Feedback } from "@/src/content";

export function MarkedAnswer({ answer, feedback, className = "original-answer" }: {
  answer: string;
  feedback: Feedback[];
  className?: string;
}) {
  return (
    <div className={className} lang="ja">
      {annotateAnswer(answer, feedback).map((part, i) => (
        <span key={i} className={part.markers.length ? "anchor" : undefined}>
          {part.text}
          {feedback.length > 1 && part.starts.map((marker) => <sup key={marker}>{marker}</sup>)}
        </span>
      ))}
    </div>
  );
}

export function FeedbackList({ feedback }: { feedback: Feedback[] }) {
  if (!feedback.length) return null;
  return (
    <ol className="feedback-list" role="list" aria-label="Feedback">
      {feedback.map((item, i) => {
        const edit = item.replacement === "" ? item.quote : item.replacement;
        return (
          <li key={i}>
            {feedback.length > 1 && <span className="marker" aria-hidden="true">{i + 1}.</span>}
            <div>
              <p>
                {item.type === "tip" && <><strong className="feedback-tip">Tip</strong>{" "}</>}
                {item.explanation}
              </p>
              {edit && !item.explanation.includes(edit) && (
                <div className="feedback-edit">
                  {item.replacement === "" && "Remove "}
                  <span lang="ja">{edit}</span>
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
