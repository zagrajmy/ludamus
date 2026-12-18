import { router } from "@inertiajs/react";
import { useState } from "react";

import type { CreateOption } from "../generated/CreateOption";
import type { DashboardCard } from "../generated/DashboardCard";
import type { DashboardSphere } from "../generated/DashboardSphere";

import { ConfirmDialog } from "../components/ConfirmDialog";
import { CreateControl } from "../components/CreateControl";
import { CsrfField } from "../components/CsrfField";
import { Icon } from "../components/Icon";
import { bellAlertOutline, checkMini, megaphoneOutline } from "../components/icons";
import { translator, useT } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

const ROLE_LINE = "mt-1 text-xs font-semibold";

/** Django's `dashboard/_role.html`: why the row is here, in one line. */
function RoleLine({ card }: { card: DashboardCard }) {
  const { t, n } = useT();
  switch (card.role) {
    case "signed_up":
      return <p className={`${ROLE_LINE} text-success-text`}>{t("You're signed up")}</p>;
    case "waitlisted":
      return <p className={`${ROLE_LINE} text-info-text`}>{t("On the waiting list")}</p>;
    case "offered":
      return (
        <p className={`${ROLE_LINE} text-warning-text`}>
          {t("A seat is held for you until %(deadline)s", { deadline: card.deadline ?? "" })}
        </p>
      );
    case "organizing":
      return <p className={`${ROLE_LINE} text-warning-text`}>{t("You organize this")}</p>;
    case "running":
      return <p className={`${ROLE_LINE} text-warning-text`}>{t("You're running this")}</p>;
    case "bookmarked":
      if (card.spotsRemaining) {
        return (
          <p className={`${ROLE_LINE} text-foreground-secondary`}>
            {n(
              "Bookmarked · %(counter)s spot left",
              "Bookmarked · %(counter)s spots left",
              card.spotsRemaining,
            )}
          </p>
        );
      }
      if (card.capacity) {
        return <p className={`${ROLE_LINE} text-danger-text`}>{t("Bookmarked · no spots left")}</p>;
      }
      return <p className={`${ROLE_LINE} text-foreground-secondary`}>{t("Bookmarked")}</p>;
    default:
      if (card.spotsRemaining) {
        return (
          <p className={`${ROLE_LINE} text-foreground-secondary`}>
            {n("%(counter)s spot left", "%(counter)s spots left", card.spotsRemaining)}
          </p>
        );
      }
      if (card.capacity) {
        return <p className={`${ROLE_LINE} text-danger-text`}>{t("No spots left")}</p>;
      }
      return null;
  }
}

const slugify = (url: string) =>
  url
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Django's `dashboard/_card.html`: one dated thing, linked to where it happens. */
function Card({ card }: { card: DashboardCard }) {
  const { t } = useT();
  const titleId = card.claimUrl === null ? undefined : slugify(card.claimUrl);
  return (
    <article className="card flex flex-col overflow-hidden">
      <a href={card.url} className="flex flex-1 flex-col hover:bg-bg-tertiary transition-colors">
        {card.coverUrl !== null && (
          // NOTE: no wider than 6:1, the band the cover upload guide keeps.
          <div
            data-cover
            className="mx-1 mt-1 rounded-xl bg-cover bg-center [--bg-tint:transparent] dark:[--bg-tint:hsl(0_0_15%/.15)] min-h-28 aspect-[6/1]"
            style={{
              backgroundImage: `linear-gradient(to bottom, var(--bg-tint), var(--bg-tint)), url('${card.coverUrl}')`,
            }}
          />
        )}
        <div className="flex flex-col gap-1 p-4">
          <h3 id={titleId} className="font-semibold leading-tight text-foreground">
            {card.title}
          </h3>
          <p className="text-sm text-foreground-secondary tabular-nums">{card.when}</p>
          <p className="text-xs text-foreground-muted">
            {card.originName}
            {card.place !== "" && ` · ${card.place}`}
          </p>
          <RoleLine card={card} />
        </div>
      </a>
      {card.claimUrl !== null && (
        <form method="post" action={card.claimUrl} className="px-4 pb-4">
          <CsrfField />
          <button
            type="submit"
            className="btn btn-primary px-3 py-1.5 text-xs gap-1.5 rounded-xl"
            aria-describedby={titleId}
          >
            <Icon icon={checkMini} className="w-4 h-4" />
            <span className="btn-label">{t("Claim my spot")}</span>
          </button>
        </form>
      )}
    </article>
  );
}

/** Django's `dashboard/_sphere.html`: a sphere to follow, with its subscribe toggle. */
function SphereCard({
  sphere,
  optionalFeatures,
  ask,
}: {
  sphere: DashboardSphere;
  optionalFeatures: boolean;
  ask: (sphere: DashboardSphere) => void;
}) {
  const { t, n } = useT();
  return (
    <article className="card flex flex-col gap-3 p-5">
      <div className="flex items-start justify-between gap-3">
        <a href={sphere.url} className="flex items-center gap-3 min-w-0">
          {sphere.logoUrl !== null && (
            <img
              src={sphere.logoUrl}
              alt=""
              width={40}
              height={40}
              loading="lazy"
              className="h-10 w-10 shrink-0 rounded-xl object-cover"
            />
          )}
          <span className="min-w-0">
            <span className="block truncate font-semibold text-foreground">{sphere.name}</span>
            <span className="block text-xs text-foreground-muted">
              {n(
                "%(counter)s event coming up",
                "%(counter)s events coming up",
                sphere.upcomingCount,
              )}
            </span>
          </span>
        </a>
      </div>
      {optionalFeatures && sphere.isSubscribed && (
        <form
          method="post"
          action={`/dashboard/spheres/${sphere.id}/do/unsubscribe`}
          className="mt-auto"
        >
          <CsrfField />
          <button
            type="submit"
            className="btn btn-secondary px-3 py-1.5 text-xs gap-1.5 rounded-xl"
          >
            <Icon icon={checkMini} className="w-4 h-4" />
            <span className="btn-label">{t("Subscribed")}</span>
          </button>
        </form>
      )}
      {optionalFeatures && !sphere.isSubscribed && (
        <div className="mt-auto">
          <button
            type="button"
            className="btn btn-primary px-3 py-1.5 text-xs gap-1.5 rounded-xl"
            onClick={() => ask(sphere)}
          >
            <Icon icon={bellAlertOutline} className="w-3.5 h-3.5" />
            <span className="btn-label">{t("Subscribe")}</span>
          </button>
        </div>
      )}
    </article>
  );
}

const SECTION_HEADING = "mb-4 text-xl font-bold text-foreground";
const TILE_GRID = "grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3";

/** Django's `dashboard/index.html`: what the member holds, what is open, and where they were. */
export default function Dashboard({
  shell,
  agenda,
  agendaMore,
  openEncounters,
  sphereFeed,
  discover,
  past,
  optionalFeatures,
  createOptions,
}: {
  shell: ShellProps;
  agenda: DashboardCard[];
  agendaMore: DashboardCard[];
  openEncounters: DashboardCard[];
  sphereFeed: DashboardCard[];
  discover: DashboardSphere[];
  past: DashboardCard[];
  optionalFeatures: boolean;
  createOptions: CreateOption[];
}) {
  const { t, n } = translator(shell.locale);
  const [asking, setAsking] = useState<DashboardSphere | null>(null);
  return (
    <Shell shell={shell} header={null}>
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold tracking-tight text-foreground">{t("Your dashboard")}</h1>
        <div className="flex flex-wrap gap-2">
          <a href="/board/" className="btn btn-secondary px-4 py-2 text-sm">
            <Icon icon={megaphoneOutline} className="w-4 h-4" />
            {t("Board")}
          </a>
          <CreateControl kinds={createOptions} t={t} />
        </div>
      </div>
      {/* NOTE: one grid, not two column stacks, so each left section starts on the same line
          as its right neighbour; the source order is the phone order. */}
      <div className="grid items-start gap-x-8 gap-y-12 lg:grid-cols-[19rem_minmax(0,1fr)]">
        <section
          className="lg:col-start-1 lg:row-start-1"
          aria-labelledby="dashboard-agenda-heading"
        >
          <h2 id="dashboard-agenda-heading" className={SECTION_HEADING}>
            {t("Coming up")}
          </h2>
          {agenda.length > 0 ? (
            <>
              <div className="grid gap-3">
                {agenda.map((card) => (
                  <Card key={card.url} card={card} />
                ))}
              </div>
              {agendaMore.length > 0 && (
                <details className="mt-3">
                  <summary className="cursor-pointer rounded-md text-sm font-medium text-foreground-secondary hover:text-foreground-primary focus-visible:outline-2 focus-visible:outline-primary">
                    {n("Show %(counter)s more", "Show %(counter)s more", agendaMore.length)}
                  </summary>
                  <div className="mt-3 grid gap-3">
                    {agendaMore.map((card) => (
                      <Card key={card.url} card={card} />
                    ))}
                  </div>
                </details>
              )}
            </>
          ) : (
            <p className="text-sm text-foreground-secondary">
              {t(
                "No upcoming plans. Sign up for or bookmark a session, or join an encounter, to see it here.",
              )}
            </p>
          )}
        </section>
        {sphereFeed.length > 0 && (
          <section
            className="lg:col-start-1 lg:row-start-2"
            aria-labelledby="dashboard-spheres-heading"
          >
            <h2 id="dashboard-spheres-heading" className={SECTION_HEADING}>
              {t("In your spheres")}
            </h2>
            <div className="grid gap-3">
              {sphereFeed.map((card) => (
                <Card key={card.url} card={card} />
              ))}
            </div>
          </section>
        )}
        <section
          className="lg:col-start-2 lg:row-start-1"
          aria-labelledby="dashboard-for-you-heading"
        >
          <h2 id="dashboard-for-you-heading" className={SECTION_HEADING}>
            {t("For you")}
          </h2>
          {openEncounters.length > 0 ? (
            <div className={TILE_GRID}>
              {openEncounters.map((card) => (
                <Card key={card.url} card={card} />
              ))}
            </div>
          ) : (
            <p className="text-sm text-foreground-secondary">
              {t("No open encounters right now. Start one and people will find it here.")}
            </p>
          )}
        </section>
        {discover.length > 0 && (
          <section
            className="lg:col-start-2 lg:row-start-2"
            aria-labelledby="dashboard-discover-heading"
          >
            <h2 id="dashboard-discover-heading" className={SECTION_HEADING}>
              {t("Spheres to discover")}
            </h2>
            {!optionalFeatures && (
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <p className="text-sm text-foreground-secondary">
                  {t("Promotional emails are off. You can still browse events and sign up.")}
                </p>
                <a
                  href="/crowd/profile/privacy/age/"
                  className="btn btn-secondary px-3 py-1.5 text-xs gap-1.5 rounded-xl"
                >
                  <span className="btn-label">{t("Update age range")}</span>
                </a>
              </div>
            )}
            <div className={TILE_GRID}>
              {discover.map((sphere) => (
                <SphereCard
                  key={sphere.id}
                  sphere={sphere}
                  optionalFeatures={optionalFeatures}
                  ask={setAsking}
                />
              ))}
            </div>
          </section>
        )}
      </div>
      {past.length > 0 && (
        <section className="mt-12" aria-labelledby="dashboard-past-events-heading">
          <h2 id="dashboard-past-events-heading" className={SECTION_HEADING}>
            {t("Past events")}
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {past.map((card) => (
              <Card key={card.url} card={card} />
            ))}
          </div>
        </section>
      )}
      <ConfirmDialog
        open={asking !== null}
        message={t(
          "We'll notify you whenever %(name)s publishes a new event. You can unsubscribe here any time.",
          { name: asking?.name ?? "" },
        )}
        labels={{
          title: t("Subscribe to %(name)s?", { name: asking?.name ?? "" }),
          cancel: t("Cancel"),
          confirm: t("Subscribe"),
        }}
        variant="primary"
        icon="bell-alert"
        onClose={() => setAsking(null)}
        onConfirm={() => {
          if (asking !== null) router.post(`/dashboard/spheres/${asking.id}/do/subscribe`);
        }}
      />
    </Shell>
  );
}
