import type { FieldAnswer } from "../generated/FieldAnswer";

import { FIELD_ICONS } from "./field-icons";
import { Icon } from "./Icon";

/** Django's `linebreaks`: a blank line starts a paragraph, a single newline breaks the line. */
function Prose({ text }: { text: string }) {
  return (
    <div className="text-sm leading-relaxed text-foreground-muted">
      {text.split(/\n{2,}/).map((paragraph, index) => (
        <p key={index}>
          {paragraph.split("\n").map((line, at) => (
            <span key={at}>
              {at > 0 && <br />}
              {line}
            </span>
          ))}
        </p>
      ))}
    </div>
  );
}

/**
 * Django's `_session_field_values.html`: a session's answers to the event's questions, each
 * under its own field name, so a proposal reads the same wherever it is shown.
 */
export function FieldAnswers({ answers }: { answers: FieldAnswer[] }) {
  return (
    <div className="space-y-4">
      {answers.map((answer) => {
        const icon = FIELD_ICONS[answer.icon];
        return (
          <div key={answer.name}>
            <h4 className="text-sm font-semibold mb-1 text-foreground-secondary">
              {icon !== undefined && <Icon icon={icon} className="w-4 h-4 inline mr-1" />}
              {answer.name}
            </h4>
            {answer.chips ? (
              <div className="flex flex-wrap gap-1.5">
                {answer.values.map((value, index) => (
                  <span
                    key={`${index}-${value}`}
                    className="inline-flex items-center gap-1 rounded-2xl font-medium px-2.5 py-1 text-sm bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300"
                  >
                    {value}
                  </span>
                ))}
              </div>
            ) : (
              <Prose text={answer.values.join("")} />
            )}
          </div>
        );
      })}
    </div>
  );
}
