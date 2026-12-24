/** Django's `proposal_status_look`: accepted and on the timetable reads "Scheduled". */
const pending: [string, string] = ["Pending", "bg-warning-bg text-warning-text"];
const tones: Record<string, [string, string]> = {
  pending,
  accepted: ["Accepted", "bg-success-bg text-success-text"],
  on_hold: ["On hold", "bg-bg-tertiary text-foreground-muted"],
  rejected: ["Rejected", "bg-danger-bg text-danger-text"],
};

export function StatusBadge({
  t,
  status,
  isScheduled,
}: {
  t: (msgid: string) => string;
  status: string;
  isScheduled: boolean;
}) {
  const [label, tone] =
    status === "accepted" && isScheduled
      ? ["Scheduled", "bg-info-bg text-info-text"]
      : (tones[status] ?? pending);
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${tone}`}
    >
      {t(label)}
    </span>
  );
}
