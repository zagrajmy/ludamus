import type { Session } from "./schedule";

import { useT } from "../../i18n";

/** From this minimum age on, a session is for adults only and says so in coral. */
export const ADULT = 18;

const CORAL = "text-coral-600 dark:text-coral-400";
const TEAL = "text-teal-700 dark:text-teal-400";

function SeatCount({ session, className = "" }: { session: Session; className?: string }) {
  const { n } = useT();
  const label =
    session.enrolled > 0
      ? n("%(counter)s free", "%(counter)s free", session.spotsLeft)
      : n("%(counter)s seat", "%(counter)s seats", session.limit);
  return (
    <span className={`${className} font-semibold tabular-nums text-foreground-muted`}>{label}</span>
  );
}

/** The compact label a ledger row and a room tile end with; nothing where sign-up is not on offer. */
export function CompactAvailability({ session }: { session: Session }) {
  const { t, n } = useT();
  switch (session.availability) {
    case "ended":
      return <span className="font-medium text-foreground-muted">{t("Ended")}</span>;
    case "in-progress":
      return <span className="font-medium text-foreground-muted">{t("In Progress")}</span>;
    case "unavailable":
      return <SeatCount session={session} />;
    case "full":
      return (
        <>
          <span className="font-semibold text-foreground-muted">{t("Full")}</span>
          {session.waiting > 0 && (
            <span className="text-foreground-muted">
              {" "}
              · {session.waiting} {t("waiting")}
            </span>
          )}
        </>
      );
    case "available":
      return (
        <span className={`font-semibold tabular-nums ${session.scarce ? CORAL : TEAL}`}>
          {n("%(counter)s spot left", "%(counter)s spots left", session.spotsLeft)}
        </span>
      );
    default:
      return null;
  }
}

/** The card footer's availability, as `_session_card.html` words it. */
export function CardAvailability({ session }: { session: Session }) {
  const { t, n } = useT();
  switch (session.availability) {
    case "full":
      return session.waiting > 0 ? (
        <span className="text-sm font-medium text-foreground-muted">
          {session.waiting} {t("waiting")}
        </span>
      ) : null;
    case "available":
      return (
        <span className={`text-sm font-semibold ${session.scarce ? CORAL : TEAL}`}>
          {n("%(counter)s spot left", "%(counter)s spots left", session.spotsLeft)}
        </span>
      );
    case "ended":
      return <span className="text-xs font-medium text-foreground-muted">{t("Ended")}</span>;
    case "in-progress":
      return <span className="text-xs font-medium text-foreground-muted">{t("In Progress")}</span>;
    case "unavailable":
      return <SeatCount session={session} className="text-sm" />;
    default:
      return null;
  }
}

/** The coral "N+" a row or tile prints after the time for an age-limited session. */
export function AgeMark({ minAge }: { minAge: number }) {
  if (minAge <= 0) {
    return null;
  }
  return (
    <>
      {" · "}
      <span className={`font-medium ${CORAL}`}>{minAge}+</span>
    </>
  );
}
