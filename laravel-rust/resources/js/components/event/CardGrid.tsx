import { useT } from "../../i18n";
import { Avatar } from "../Avatar";
import { FIELD_ICONS } from "../field-icons";
import { GuildNotch } from "../GuildMark";
import { Icon } from "../Icon";
import { clockMini, mapPinMini, plusMini } from "../icons";
import { CardAvailability } from "./Availability";
import { DayFold, useDayFolds } from "./DayFold";
import { Location } from "./Location";
import {
  type Day,
  type Pill,
  placedByDay,
  type Session,
  sessionAttributes,
  viewerEnrolled,
  slotsOf,
} from "./schedule";
import { CoverHeading } from "./SessionDialog";
import { SessionLink } from "./SessionLink";

const PILL =
  "inline-flex min-w-0 items-center gap-1 rounded-2xl font-medium max-w-full bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300 text-sm px-2.5 py-0.5";

function FieldPill({ pill }: { pill: Pill }) {
  const icon = FIELD_ICONS[pill.icon];
  return (
    <span className={PILL} title={pill.value}>
      {icon !== undefined && <Icon icon={icon} className="size-3.5 opacity-80" />}
      <span className="truncate">{pill.value}</span>
    </span>
  );
}

/** Django's `session_tags_cloud.html`: the answers shown on cards, the age pill, and "+N". */
export function TagsCloud({
  session,
}: {
  session: { pills: Pill[]; overflow: Pill[]; minAge: number };
}) {
  const { t } = useT();
  if (session.pills.length === 0 && session.minAge <= 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap gap-1 mt-2 session-tags-cloud items-center">
      {session.pills.map((pill, index) => (
        <FieldPill key={`${index}-${pill.value}`} pill={pill} />
      ))}
      {session.minAge > 0 && (
        <span
          className="px-2.5 py-0.5 rounded-2xl text-sm font-medium max-w-full truncate bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300"
          title={`${t("Minimum age")}: ${session.minAge} ${t("years")}`}
        >
          <span className="sr-only">{t("Minimum age")}:</span>
          <span>{session.minAge}+</span>
        </span>
      )}
      {session.overflow.length > 0 && (
        <div className="session-tags-more relative inline-flex items-center justify-center pointer-events-auto">
          <div className="session-tags-popover pointer-events-none" role="tooltip">
            <div className="session-tags-bubble rounded-xl border border-border bg-bg-secondary p-2 shadow-(--shadow-elevated) flex flex-wrap gap-1">
              {session.overflow.map((pill, index) => (
                <FieldPill key={`${index}-${pill.value}`} pill={pill} />
              ))}
            </div>
          </div>
          <span className="text-sm font-medium text-foreground-muted hover:text-foreground-secondary cursor-help border-b border-dotted border-foreground-muted hover:border-foreground-secondary">
            +{session.overflow.length}
          </span>
        </div>
      )}
    </div>
  );
}

export function Card({
  session,
  slug,
  onOpen,
  linkBase,
}: {
  session: Session;
  slug: string;
  onOpen: (session: Session) => void;
  linkBase?: string;
}) {
  const { n } = useT();
  return (
    <article
      className="h-full min-w-0 print:break-inside-avoid"
      data-session-wrapper=""
      data-session-card={session.id}
    >
      <div
        className={`session relative flex h-full w-full flex-col rounded-2xl border duration-100 ring-offset-background ring-offset-[.5px] bg-(--card-surface) [--card-surface:var(--color-neutral-50)] dark:[--card-surface:var(--color-neutral-800)] border-border hover:ring-1 hover:ring-neutral-200 dark:hover:ring-neutral-600 hover:[--pb-scale:1.01] ${viewerEnrolled(session) ? "ring-2 ring-coral-400" : ""}`}
        {...sessionAttributes(session)}
      >
        <SessionLink session={session} onOpen={onOpen} className="rounded-2xl" base={linkBase} />
        {session.coverUrl !== null && (
          <CoverHeading
            url={session.coverUrl}
            title={session.title}
            titleInset="ps-3 pb-2"
            floor="min-h-40"
          />
        )}
        <div className="relative z-10 flex min-h-0 flex-1 flex-col px-4 pb-4 pointer-events-none pt-4 print:px-3 print:pb-3 print:pt-2">
          <header>
            {session.coverUrl === null && (
              <h3
                className="w-fit overflow-hidden wrap-anywhere text-pretty text-3xl font-bold leading-tight tracking-tight text-foreground-primary print:text-lg"
                data-morph="title"
              >
                {session.title}
              </h3>
            )}
            {(session.host !== "" || session.enrolled > 0) && (
              <div className="flex items-center gap-2.5 my-3.5 first:mt-0 min-w-0 flex-nowrap">
                {session.host !== "" && (
                  <>
                    <span className="shrink-0 relative" data-morph="avatar">
                      <Avatar
                        name={session.host}
                        url={session.hostAvatar}
                        flagged={session.hostFlagged}
                      />
                      <GuildNotch
                        guild={session.guild}
                        flagged={session.hostFlagged}
                        ring="ring-2 ring-(--card-surface)"
                      />
                    </span>
                    <span
                      className="shrink-0 max-w-48 truncate text-base font-medium text-foreground-secondary"
                      data-morph="host"
                      data-ph-public=""
                    >
                      {session.host}
                    </span>
                  </>
                )}
                {session.enrolled > 0 && (
                  <span
                    className="shrink-0 flex justify-end grow -space-x-2"
                    role="img"
                    aria-label={n(
                      "%(counter)s participant enrolled",
                      "%(counter)s participants enrolled",
                      session.enrolled,
                    )}
                  >
                    {session.faces.map((face, index) => (
                      <Avatar
                        key={`${index}-${face.name}`}
                        name={face.name}
                        url={face.url}
                        size="w-7 h-7"
                        flagged={face.flagged}
                      />
                    ))}
                  </span>
                )}
              </div>
            )}
          </header>
          {session.description !== "" && (
            <p className="pointer-events-auto select-text text-sm mb-2 line-clamp-3 text-foreground-primary">
              {session.description}
            </p>
          )}
          <div className="relative" data-morph="tags">
            <TagsCloud session={session} />
          </div>
          <div className="flex-1" />
          <div
            className="mt-auto pt-4 flex items-center justify-between gap-3 min-w-0"
            data-morph="meta"
          >
            <div className="flex items-center gap-1.5 text-sm text-foreground-secondary min-w-0 overflow-hidden">
              {session.crumbs.length > 0 && (
                <>
                  <Icon icon={mapPinMini} className="size-4 text-foreground-muted/80" />
                  <Location session={session} slug={slug} />
                </>
              )}
              {session.duration !== "" && (
                <>
                  <Icon icon={clockMini} className="size-4 text-foreground-muted/80" />
                  <span className="shrink-0">{session.duration}</span>
                </>
              )}
            </div>
            <div className="shrink-0 flex items-center gap-2 print:hidden">
              <CardAvailability session={session} />
            </div>
          </div>
        </div>
        <div className="h-0" aria-hidden="true" data-morph="footer" />
      </div>
    </article>
  );
}

/** Django's card schedule for a small event: cards by day, then by start hour. */
export function CardGrid({
  sessions,
  days,
  visible,
  slug,
  isProposalActive,
  isLive,
  onOpen,
}: {
  sessions: Session[];
  days: Day[];
  visible: Set<number>;
  slug: string;
  isProposalActive: boolean;
  isLive: boolean;
  onOpen: (session: Session) => void;
}) {
  const { t, n } = useT();
  const { folded, toggle } = useDayFolds(days);
  const allSlots = placedByDay(sessions, days).map(slotsOf);
  const proposable = isProposalActive && allSlots.flat().length > 1;
  const upNext = allSlots
    .flat()
    .find((slot) => !slot.items.every((item) => item.session.ended))?.hour;
  return (
    <div>
      {days.map((day, index) => {
        const slots = allSlots[index]
          .map((slot) => ({
            ...slot,
            items: slot.items.filter((item) => visible.has(item.session.id)),
          }))
          .filter((slot) => slot.items.length > 0);
        if (slots.length === 0) {
          return null;
        }
        const open = !folded.has(day.key);
        const panel = `schedule-day-${day.key}`;
        return (
          <section
            key={day.key}
            data-schedule-day={day.key}
            data-day={day.key}
            data-folded={open ? undefined : ""}
          >
            {days.length > 1 && (
              <h3 className="mb-2 border-b border-border pb-1 text-sm font-bold uppercase tracking-wide text-foreground-secondary print:break-after-avoid">
                <DayFold day={day} open={open} controls={panel} onToggle={() => toggle(day.key)} />
              </h3>
            )}
            <div id={panel} data-day-panel hidden={!open}>
              {slots.map((slot, slotIndex) => {
                const labelId = `${panel}-slot-${slotIndex + 1}`;
                const ended = slot.items.every((item) => item.session.ended);
                return (
                  <div
                    key={slot.hour}
                    className="mb-8 time-slot-section print:mb-4 print:break-inside-avoid"
                    role="group"
                    aria-labelledby={labelId}
                    data-ended={ended ? "" : undefined}
                  >
                    <div className="flex min-h-8 items-center gap-4 mb-3 px-2">
                      <div
                        id={labelId}
                        className={`text-sm font-semibold tabular-nums ${ended ? "text-foreground-muted" : "text-foreground"}`}
                      >
                        {days.length === 1 && `${slot.date} – `}
                        {slot.label}
                      </div>
                      {isLive && slot.hour === upNext && (
                        <span className="text-sm text-teal-600 dark:text-teal-400 font-medium flex items-center gap-1.5 print:hidden">
                          <span className="w-2 h-2 bg-teal-500 rounded-full live-dot" />
                          {t("Now")}
                        </span>
                      )}
                      <span className="ml-auto text-xs text-foreground-muted">
                        {n("%(count)s session", "%(count)s sessions", slot.items.length)}
                      </span>
                      {proposable && !ended && (
                        <a
                          href={`/event/${slug}/session/propose/`}
                          className="print:hidden text-teal-600 bg-teal-400/20 dark:bg-teal-800/20 dark:text-teal-400 gap-1.5 p-1.5 rounded-lg hover:bg-teal-400/30 dark:hover:bg-teal-800/30 transition-colors hover:duration-0 shrink-0"
                        >
                          <Icon icon={plusMini} className="size-4" />
                          <span className="sr-only">{t("Propose")}</span>
                        </a>
                      )}
                    </div>
                    <div className="session-grid grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4 print:grid-cols-2 print:gap-3">
                      {slot.items.map(({ session, tile }) => (
                        <Card
                          key={`${session.id}-${tile.day}`}
                          session={session}
                          slug={slug}
                          onOpen={onOpen}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
