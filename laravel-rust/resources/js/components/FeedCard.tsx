import { useState } from "react";

import type { IconData } from "./Icon";

import { useT } from "../i18n";
import { Icon } from "./Icon";
import {
  clipboardDocumentSolid,
  eyeSlashOutline,
  linkOutline,
  lockClosedOutline,
  mapPinOutline,
  pencilSquareOutline,
  puzzlePieceOutline,
  squares2x2Outline,
  usersOutline,
} from "./icons";

export type DateLeaf = {
  band: string;
  bandIsLong: boolean;
  datetime: string;
  day: string;
  hour: string;
  /** One day (today? a Sunday?) or several (still running?). */
  span: { kind: "day"; today: boolean; sunday: boolean } | { kind: "range"; ongoing: boolean };
  label: string;
  weekday: string;
};

type Attendance =
  | { kind: "attending"; count: number }
  | { kind: "full" }
  | { kind: "signedUp"; count: number; max: number }
  | { kind: "spotsLeft"; left: number };

export type FeedItem =
  | {
      type: "event";
      slug: string;
      name: string;
      descriptionText: string;
      coverUrl: string;
      leaf: DateLeaf;
      sessionCount: number;
      isLinkOnly: boolean;
      isUnpublished: boolean;
      isProposalActive: boolean;
    }
  | {
      type: "encounter";
      shareCode: string;
      title: string;
      coverUrl: string;
      leaf: DateLeaf;
      game: string | null;
      place: string | null;
      organizerName: string | null;
      isMine: boolean;
      isPublic: boolean;
      attendance: Attendance;
    };

const cx = (...classes: (string | false | undefined)[]) => classes.filter(Boolean).join(" ");

/** Django's `components/date_leaf.html`: a tear-off calendar page. */
export function DateLeafBadge({ leaf }: { leaf: DateLeaf }) {
  return (
    <time
      dateTime={leaf.datetime}
      className="relative flex w-[58px] flex-col items-center overflow-hidden rounded-[7px] bg-bg-secondary text-center leading-none tabular-nums text-foreground shadow-[0_3px_10px_rgb(60_40_20/.10),0_1px_2px_rgb(60_40_20/.08)] ring-1 ring-black/8 dark:bg-bg-tertiary dark:shadow-[0_6px_16px_rgb(0_0_0/.32)] dark:ring-white/8"
    >
      <span className="sr-only">{leaf.label}</span>
      <span
        aria-hidden="true"
        className={cx(
          "self-stretch whitespace-nowrap bg-coral-600 pt-1 font-bold uppercase text-white dark:bg-coral-700",
          leaf.bandIsLong
            ? "pb-1 text-[9px] tracking-[.02em]"
            : "pb-[3px] text-[10px] tracking-[.12em]",
        )}
      >
        {leaf.band}
      </span>
      <span
        aria-hidden="true"
        className={cx(
          "whitespace-nowrap font-bold",
          leaf.span.kind === "range"
            ? "pt-2 pb-px text-base tracking-[-.045em]"
            : "pt-1.5 text-[26px] tracking-[-.02em]",
          leaf.span.kind === "day" && leaf.span.sunday && "text-coral-700 dark:text-coral-400",
        )}
      >
        {leaf.day}
      </span>
      <span
        aria-hidden="true"
        className={cx(
          "mt-[3px] whitespace-nowrap font-semibold uppercase",
          leaf.span.kind === "range" ? "text-[9px]" : "text-[10px] tracking-[.06em]",
          leaf.span.kind === "day" && leaf.span.today
            ? "text-coral-700 dark:text-coral-300"
            : "text-foreground-muted",
        )}
      >
        {leaf.weekday}
      </span>
      <span
        aria-hidden="true"
        className={cx(
          "mt-[7px] self-stretch whitespace-nowrap border-t border-dashed border-warm-300 pt-[5px] pb-1.5 text-xs font-semibold dark:border-neutral-600",
          leaf.span.kind === "range" && leaf.span.ongoing && "text-coral-700 dark:text-coral-300",
        )}
      >
        {leaf.hour}
      </span>
    </time>
  );
}

export function CoverTint({ url, className }: { url: string; className: string }) {
  return (
    <div
      data-cover=""
      className={`mx-1 mt-1 rounded-xl bg-cover bg-center [--bg-tint:transparent] dark:[--bg-tint:hsl(0_0_15%/.15)] ${className}`}
      style={{
        backgroundImage: `linear-gradient(to bottom, var(--bg-tint), var(--bg-tint)), url('${url}')`,
      }}
    />
  );
}

function FeedCover({ url, leaf }: { url: string; leaf: DateLeaf }) {
  return (
    <div className="relative">
      <CoverTint url={url} className="aspect-[2/1]" />
      <div className="absolute left-4 -bottom-7 z-10">
        <DateLeafBadge leaf={leaf} />
      </div>
    </div>
  );
}

type Tone = "state" | "quiet" | "secondary";

const toneClass: Record<Tone, string> = {
  quiet: "text-foreground-muted",
  secondary: "text-foreground-secondary",
  state: "text-coral-700 dark:text-coral-300",
};

function FeedTag({
  label,
  icon,
  tone = "secondary",
  truncate = false,
}: {
  label: string;
  icon?: IconData;
  tone?: Tone;
  truncate?: boolean;
}) {
  return (
    <span
      className={cx(
        "inline-flex min-h-3.5 items-center gap-[5px] whitespace-nowrap text-[13px] font-medium",
        truncate ? "min-w-0 shrink" : "shrink-0",
        toneClass[tone],
      )}
    >
      {icon && <Icon icon={icon} className="size-3.5 -translate-y-[1.5px]" />}
      <span
        className={cx("text-box-trim-both", truncate && "min-w-0 overflow-x-clip text-ellipsis")}
      >
        {label}
      </span>
    </span>
  );
}

const cardFrame =
  "relative flex flex-col rounded-2xl border border-neutral-200/50 bg-bg-secondary ring-offset-[.5px] ring-offset-background duration-100 dark:border-neutral-700/50";

const footerRow =
  "border-t border-neutral-200/50 pt-3 text-sm text-foreground-secondary dark:border-neutral-700/50";

function EventCard({
  card,
  showHidden,
}: {
  card: Extract<FeedItem, { type: "event" }>;
  showHidden: boolean;
}) {
  const { t, n } = useT();
  return (
    <a
      href={`/event/${card.slug}/`}
      className={cx(cardFrame, "hover:ring-1 hover:ring-neutral-200 dark:hover:ring-neutral-600")}
    >
      <FeedCover url={card.coverUrl} leaf={card.leaf} />
      <div className="flex flex-1 flex-col px-4 pb-4">
        <div className="ml-[70px] flex min-h-7 min-w-0 items-end justify-end gap-x-3.5">
          {showHidden && card.isLinkOnly && (
            <FeedTag icon={linkOutline} label={t("Link only")} tone="quiet" />
          )}
          {showHidden && !card.isLinkOnly && card.isUnpublished && (
            <FeedTag icon={eyeSlashOutline} label={t("Unpublished")} tone="quiet" />
          )}
          {card.isProposalActive && (
            <FeedTag icon={pencilSquareOutline} label={t("Proposals open")} tone="state" />
          )}
        </div>
        <h3 className="mt-3.5 text-lg font-semibold leading-tight text-foreground">{card.name}</h3>
        {card.descriptionText !== "" && (
          <p className="mt-1.5 line-clamp-2 text-sm text-foreground-secondary">
            {card.descriptionText}
          </p>
        )}
        <div className="mt-auto pt-4">
          <div className={cx("flex items-center gap-1.5", footerRow)}>
            <Icon icon={squares2x2Outline} className="h-4 w-4" />
            <span className="text-box-trim-both">
              {n("%(counter)s session", "%(counter)s sessions", card.sessionCount)}
            </span>
          </div>
        </div>
      </div>
    </a>
  );
}

function attendanceLabel(attendance: Attendance, { t, n }: ReturnType<typeof useT>) {
  switch (attendance.kind) {
    case "attending":
      return `${attendance.count} ${t("attending")}`;
    case "full":
      return t("Full");
    case "signedUp":
      return t("%(count)s of %(max)s signed up", { count: attendance.count, max: attendance.max });
    case "spotsLeft":
      return n("%(counter)s spot left", "%(counter)s spots left", attendance.left);
  }
}

function CopyShareLink({ path }: { path: string }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn btn-secondary text-sm w-full"
      onClick={() => {
        void navigator.clipboard.writeText(`${window.location.origin}${path}`).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        });
      }}
    >
      <Icon icon={clipboardDocumentSolid} className="h-4 w-4 flex-shrink-0" />
      <span className="truncate">{path}</span>
      <span
        role="status"
        aria-live="polite"
        data-show={copied ? "" : undefined}
        className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md bg-bg-secondary px-2 py-1 text-xs font-medium tracking-[0.01em] text-foreground shadow-(--shadow-card) ring-1 ring-border origin-bottom opacity-0 scale-90 translate-y-0.5 transition duration-150 ease-out data-[show]:opacity-100 data-[show]:scale-100 data-[show]:translate-y-0 data-[show]:duration-300 data-[show]:ease-spring-a-bit"
      >
        {copied ? t("Copied!") : ""}
      </span>
    </button>
  );
}

export function EncounterCard({ card }: { card: Extract<FeedItem, { type: "encounter" }> }) {
  const translate = useT();
  const { t } = translate;
  const sharePath = `/e/${card.shareCode}/`;
  return (
    <div
      className={cx(
        cardFrame,
        "has-[>a:hover]:ring-1 has-[>a:hover]:ring-neutral-200 dark:has-[>a:hover]:ring-neutral-600",
      )}
    >
      <a href={sharePath} className="flex flex-1 flex-col rounded-2xl">
        <FeedCover url={card.coverUrl} leaf={card.leaf} />
        <div className="flex flex-1 flex-col px-4 pb-4">
          <div className="ml-[70px] flex min-h-7 min-w-0 items-end justify-end gap-x-3.5">
            {card.isMine && <FeedTag label={t("You organize")} tone="state" />}
            {card.game !== null && <FeedTag icon={puzzlePieceOutline} label={card.game} truncate />}
          </div>
          <h3 className="mt-3.5 text-lg font-semibold leading-tight text-foreground">
            {card.title}
          </h3>
          {card.organizerName !== null && (
            <p className="mt-1.5 text-sm text-foreground-secondary">
              {t("Hosted by %(name)s", { name: card.organizerName })}
            </p>
          )}
          {card.isMine && card.place !== null && (
            <p className="mt-1.5 text-sm text-foreground-secondary">{card.place}</p>
          )}
          <div className="mt-auto pt-4">
            <div className={cx("flex min-w-0 items-center justify-between gap-3", footerRow)}>
              {!card.isMine && card.place !== null && (
                <span className="flex min-w-0 items-center gap-1.5">
                  <Icon icon={mapPinOutline} className="h-4 w-4" />
                  <span className="truncate">{card.place}</span>
                </span>
              )}
              <span className="flex shrink-0 items-center gap-1.5">
                <Icon icon={usersOutline} className="h-4 w-4" />
                <span className="text-box-trim-both">
                  {attendanceLabel(card.attendance, translate)}
                </span>
              </span>
              {card.isMine && !card.isPublic && (
                <span className="flex shrink-0 items-center gap-1.5 text-foreground-muted">
                  <Icon icon={lockClosedOutline} className="h-4 w-4" />
                  <span className="text-box-trim-both">{t("Link only")}</span>
                </span>
              )}
            </div>
          </div>
        </div>
      </a>
      {card.isMine && <CopyShareLink path={sharePath} />}
    </div>
  );
}

export function FeedGrid({
  items,
  showHidden,
  className = "",
}: {
  items: FeedItem[];
  showHidden: boolean;
  className?: string;
}) {
  return (
    <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 ${className}`}>
      {items.map((item) =>
        item.type === "event" ? (
          <EventCard key={`event-${item.slug}`} card={item} showHidden={showHidden} />
        ) : (
          <EncounterCard key={`encounter-${item.shareCode}`} card={item} />
        ),
      )}
    </div>
  );
}
