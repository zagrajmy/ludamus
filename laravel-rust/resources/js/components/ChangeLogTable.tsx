import type { ChangeLogEntry } from "../generated/ChangeLogEntry";

const th = "px-6 py-3 text-left text-xs font-medium text-foreground-muted uppercase tracking-wider";

/** Django's `panel/parts/_change-log-table.html`: each logged edit, field by field, old → new. */
export function ChangeLogTable({
  entries,
  itemHeader,
  emptyText,
  labels,
  onRevert,
}: {
  entries: ChangeLogEntry[];
  itemHeader?: string;
  emptyText: string;
  labels: { time: string; user: string; changes: string; actions: string; revert: string };
  onRevert?: (entry: ChangeLogEntry) => void;
}) {
  if (entries.length === 0) {
    return emptyText === "" ? null : (
      <div className="text-sm text-foreground-muted max-sm:px-3">{emptyText}</div>
    );
  }
  const revertible = onRevert !== undefined && entries.some((entry) => entry.revertible);
  return (
    <div className="card overflow-x-auto">
      <table className="min-w-full divide-y divide-border">
        <thead className="bg-bg-tertiary">
          <tr>
            <th scope="col" className={th}>
              {labels.time}
            </th>
            <th scope="col" className={th}>
              {labels.user}
            </th>
            {itemHeader !== undefined && (
              <th scope="col" className={th}>
                {itemHeader}
              </th>
            )}
            <th scope="col" className={th}>
              {labels.changes}
            </th>
            {revertible && (
              <th scope="col" className="px-6 py-3">
                <span className="sr-only">{labels.actions}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody className="bg-bg-secondary divide-y divide-border">
          {entries.map((entry) => (
            <tr key={entry.id} className="align-top">
              <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground-muted">
                {entry.time}
              </td>
              <td className="px-6 py-4 text-sm text-foreground">{entry.user}</td>
              {itemHeader !== undefined && (
                <td className="px-6 py-4 text-sm font-medium text-foreground">{entry.item}</td>
              )}
              <td className="px-6 py-4 text-sm text-foreground-secondary">
                <ul className="space-y-1">
                  {entry.changes.map((change, index) => (
                    <li key={index}>
                      <span className="font-medium text-foreground">{change.label}:</span>{" "}
                      <span className="text-foreground-muted">{change.old}</span>{" "}
                      <span aria-hidden="true">→</span> <span>{change.new}</span>
                    </li>
                  ))}
                </ul>
              </td>
              {revertible && (
                <td className="px-6 py-4 text-right">
                  {entry.revertible && (
                    <button
                      type="button"
                      className="btn btn-danger px-3 py-1.5 text-xs gap-1.5 rounded-xl"
                      onClick={() => onRevert(entry)}
                    >
                      {labels.revert}
                    </button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
