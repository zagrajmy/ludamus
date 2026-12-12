import type { DashboardCard } from "../generated/DashboardCard";

import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

type T = ReturnType<typeof translator>["t"];

function RoleLine({ card, t }: { card: DashboardCard; t: T }) {
  switch (card.role) {
    case "signed_up":
      return (
        <p className="mt-1 text-xs font-semibold text-success-text">{t("You're signed up")}</p>
      );
    case "waitlisted":
      return (
        <p className="mt-1 text-xs font-semibold text-info-text">{t("On the waiting list")}</p>
      );
    case "offered":
      return (
        <p className="mt-1 text-xs font-semibold text-warning-text">
          {t("A seat is held for you until %(deadline)s", { deadline: card.place })}
        </p>
      );
    case "attended":
      return null;
  }
}

/** Django's `dashboard/_card.html`: one dated thing, linked to where it happens. */
function Card({ card, t }: { card: DashboardCard; t: T }) {
  const place = card.role === "offered" ? "" : card.place;
  return (
    <article className="card flex flex-col overflow-hidden">
      <a href={card.url} className="flex flex-1 flex-col hover:bg-bg-tertiary transition-colors">
        <div className="flex flex-col gap-1 p-4">
          <h3 className="font-semibold leading-tight text-foreground">{card.title}</h3>
          <p className="text-sm text-foreground-secondary tabular-nums">{card.when}</p>
          <p className="text-xs text-foreground-muted">
            {card.originName}
            {place !== "" && ` · ${place}`}
          </p>
          <RoleLine card={card} t={t} />
        </div>
      </a>
    </article>
  );
}

/** Django's `dashboard/index.html`, in part: what is coming up and where the member has been. */
export default function Dashboard({
  shell,
  agenda,
  past,
}: {
  shell: ShellProps;
  agenda: DashboardCard[];
  past: DashboardCard[];
}) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell}>
      <div className="w-full pt-4">
        <h1 className="text-3xl font-bold tracking-tight text-foreground">{t("Your dashboard")}</h1>
        <section className="mt-8" aria-labelledby="dashboard-agenda-heading">
          <h2 id="dashboard-agenda-heading" className="mb-4 text-xl font-bold text-foreground">
            {t("Coming up")}
          </h2>
          {agenda.length > 0 ? (
            <div className="grid gap-3">
              {agenda.map((card) => (
                <Card key={card.url} card={card} t={t} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-foreground-secondary">
              {t(
                "No upcoming plans. Sign up for or bookmark a session, or join an encounter, to see it here.",
              )}
            </p>
          )}
        </section>
        {past.length > 0 && (
          <section className="mt-12" aria-labelledby="dashboard-past-events-heading">
            <h2
              id="dashboard-past-events-heading"
              className="mb-4 text-xl font-bold text-foreground"
            >
              {t("Past events")}
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {past.map((card) => (
                <Card key={card.url} card={card} t={t} />
              ))}
            </div>
          </section>
        )}
      </div>
    </Shell>
  );
}
