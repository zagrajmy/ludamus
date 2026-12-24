import { Icon, type IconData } from "../components/Icon";

const PILL =
  "bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300 text-xs px-2 py-0.5";

/** Django's `components/pill_list.html`: three pills, then a "+N" that names the rest. */
export function PillList({ items, icon, none }: { items: string[]; icon: IconData; none: string }) {
  if (items.length === 0) {
    return (
      <span className="text-foreground-muted">
        <span aria-hidden="true">—</span>
        <span className="sr-only">{none}</span>
      </span>
    );
  }
  const rest = items.slice(3);
  return (
    <ul className="flex min-w-0 flex-wrap items-center gap-1">
      {items.slice(0, 3).map((value) => (
        <li key={value} className="flex min-w-0">
          <span
            className={`inline-flex min-w-0 items-center gap-1 rounded-2xl font-medium max-w-[200px] ${PILL}`}
            title={value}
          >
            <Icon icon={icon} className="size-3.5 shrink-0 opacity-80" />
            <span className="truncate">{value}</span>
          </span>
        </li>
      ))}
      {rest.length > 0 && (
        <li className="flex">
          <span
            className={`inline-flex items-center rounded-2xl ${PILL} font-medium`}
            title={rest.join(", ")}
          >
            {`+${rest.length}`}
            <span className="sr-only">{`: ${rest.join(", ")}`}</span>
          </span>
        </li>
      )}
    </ul>
  );
}
