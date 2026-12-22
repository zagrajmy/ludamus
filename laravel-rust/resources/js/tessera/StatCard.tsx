/**
 * Django's `components/stat_card.html`: one number and what it means. `of` shows the number as a
 * fraction (pass it even when both sides are zero, so `0/0` still reads as one); `suffix` adds a
 * unit such as `%`.
 */
export function StatCard({
  value,
  of,
  suffix,
  label,
}: {
  value: string | number;
  of?: number;
  suffix?: string;
  label: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-bg-tertiary p-3">
      <div className="text-2xl font-semibold tabular-nums">
        {value}
        {of !== undefined && `/${of}`}
        {suffix}
      </div>
      <div className="mt-0.5 text-xs text-foreground-muted">{label}</div>
    </div>
  );
}
