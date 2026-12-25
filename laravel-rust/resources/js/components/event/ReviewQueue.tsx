import { memo } from "react";

import type { ProposalCard } from "../../generated/ProposalCard";
import type { ReviewQueueProps } from "../../generated/ReviewQueueProps";

import { useT } from "../../i18n";
import { Avatar } from "../Avatar";
import { Icon } from "../Icon";
import { calendarDaysMini, clockMini, inboxMini, lightBulbMini } from "../icons";
import { TagsCloud } from "./CardGrid";
import { CoverHeading } from "./SessionDialog";

export type { ProposalCard, ReviewQueueProps };

/** Django's `_proposal_slot.html`: the earliest time offered, then a count of the rest. */
function OfferedSlot({ card }: { card: ProposalCard }) {
  const { t, n } = useT();
  if (card.firstOffer === "") {
    return <span className="shrink-0">{t("Any time")}</span>;
  }
  const extra = card.moreOffers.length;
  return (
    <>
      <span className="truncate tabular-nums">{card.firstOffer}</span>
      {extra > 0 && (
        <span className="shrink-0 text-foreground-muted">
          {n("+%(counter)s more", "+%(counter)s more", extra, { counter: extra })}
          <span className="sr-only">{` ${card.moreOffers.join(", ")}`}</span>
        </span>
      )}
    </>
  );
}

export function Proposal({
  card,
  own,
  lazyCover = false,
}: {
  card: ProposalCard;
  own: boolean;
  lazyCover?: boolean;
}) {
  const { t, n } = useT();
  const label = own
    ? t("Edit proposal %(title)s", { title: card.title })
    : t("Review proposal %(title)s", { title: card.title });
  return (
    <article
      className="h-full min-w-0 print:break-inside-avoid"
      data-session-wrapper=""
      data-session-card={card.id}
    >
      <div
        className="session relative flex h-full w-full flex-col rounded-2xl border duration-100 ring-offset-background ring-offset-[.5px] bg-(--card-surface) [--card-surface:var(--color-proposal-surface)] border-dashed border-warm-400 dark:border-warm-700 hover:ring-1 hover:ring-neutral-200 dark:hover:ring-neutral-600"
        data-session-id={card.id}
        data-status="proposal"
        data-takes-enrollment="false"
      >
        {card.url !== null && (
          <a href={card.url} className="session-link absolute inset-0 z-10 rounded-2xl">
            <span className="sr-only">{label}</span>
          </a>
        )}
        {card.coverUrl !== null && (
          <CoverHeading
            url={card.coverUrl}
            lazyCover={lazyCover}
            title={card.title}
            titleInset="ps-3 pb-2"
            floor="min-h-40"
          />
        )}
        <div className="relative z-10 flex min-h-0 flex-1 flex-col px-4 pb-4 pointer-events-none pt-4">
          <header>
            {card.coverUrl === null && (
              <h3 className="w-fit overflow-hidden wrap-anywhere text-pretty text-3xl font-bold leading-tight tracking-tight text-foreground-primary">
                {card.title}
              </h3>
            )}
            {card.host !== "" && (
              <div className="flex items-center gap-2.5 my-3.5 first:mt-0 min-w-0 flex-nowrap">
                <span className="shrink-0 relative">
                  <Avatar name={card.host} url={card.hostAvatar} />
                </span>
                <span className="shrink-0 max-w-[12rem] truncate text-base font-medium text-foreground-secondary">
                  {card.host}
                </span>
              </div>
            )}
          </header>
          {card.description !== "" && (
            <p className="pointer-events-auto select-text text-sm mb-2 line-clamp-3 text-foreground-primary">
              {card.description}
            </p>
          )}
          <div className="relative">
            <TagsCloud session={card} />
          </div>
          <div className="flex-1" />
          <div className="mt-auto pt-4 flex items-center justify-between gap-3 min-w-0">
            <div className="flex items-center gap-1.5 text-sm text-foreground-secondary min-w-0 overflow-hidden">
              <Icon icon={calendarDaysMini} className="size-4 shrink-0 text-foreground-muted/80" />
              <OfferedSlot card={card} />
              {card.duration !== "" && (
                <>
                  <Icon icon={clockMini} className="size-4 shrink-0 text-foreground-muted/80" />
                  <span className="shrink-0">{card.duration}</span>
                </>
              )}
            </div>
            <div className="shrink-0 flex items-center gap-2 print:hidden">
              {card.limit > 0 && (
                <span className="text-sm font-semibold tabular-nums text-foreground-muted">
                  {n("%(counter)s seat", "%(counter)s seats", card.limit, { counter: card.limit })}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

/** Django's `_proposal_section.html`: the organizer's review queue, or the author's own
 * proposals still waiting. */
export const ReviewQueue = memo(function ReviewQueue({ queue }: { queue: ReviewQueueProps }) {
  const { t, n } = useT();
  const own = queue.kind === "own";
  const wizard = t("Superuser magic: you see this without being an organizer of this event.");
  const headingId = own ? "own-proposals-heading" : "pending-proposals-heading";
  const count = queue.cards.length;
  return (
    <section className="mt-12 time-slot-section print:hidden" aria-labelledby={headingId}>
      <div className="flex items-center gap-4 mb-4">
        {own ? (
          <h2
            id={headingId}
            className="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold bg-amber-100 dark:bg-amber-900/10 text-amber-700 dark:text-amber-400"
          >
            <Icon icon={lightBulbMini} className="w-4 h-4" />
            {t("Your pending proposals")}
          </h2>
        ) : (
          <h2
            id={headingId}
            className="inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold bg-warm-200 dark:bg-warm-800/30 text-warm-700 dark:text-warm-400"
          >
            <Icon icon={inboxMini} className="w-4 h-4" />
            {t("Proposals to review")}
            {queue.wizard && (
              <span title={wizard} className="cursor-help" aria-hidden="true">
                🧙
              </span>
            )}
          </h2>
        )}
        {queue.wizard && <span className="sr-only">{wizard}</span>}
        <div className="h-px grow bg-border" />
        <span className="text-xs text-foreground-muted">
          {own
            ? n("%(counter)s proposal", "%(counter)s proposals", count, { counter: count })
            : n("%(counter)s waiting", "%(counter)s waiting", count, { counter: count })}
        </span>
      </div>
      <div className="session-grid grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* The first row can be visible on an event without a schedule, up to three cards wide. */}
        {queue.cards.map((card, index) => (
          <Proposal key={card.id} card={card} own={own} lazyCover={index >= 3} />
        ))}
      </div>
    </section>
  );
});
