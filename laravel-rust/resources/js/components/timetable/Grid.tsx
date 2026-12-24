import type { CSSProperties } from "react";

import type { TimetableBlock as Block } from "../../generated/TimetableBlock";
import type { TimetableBlockState as BlockState } from "../../generated/TimetableBlockState";
import type { TimetableGrid as GridData } from "../../generated/TimetableGrid";
import type { TimetableGridDay as Day } from "../../generated/TimetableGridDay";
import type { Translate } from "../../i18n";

import { IconButton } from "../../tessera/Button";
import { Range } from "../../tessera/Range";
import { Icon } from "../Icon";
import { chevronLeftMini, chevronRightMini, lockClosedMini } from "../icons";
import { ToolbarLabel } from "./Controls";

type Vars = CSSProperties & Record<`--${string}`, string | number>;

/** Django's `timetable_tags` tones: the block's look follows its warning, set in one place. */
const TONES: Record<BlockState, { surface: string; title: string; meta: string; icon: string }> = {
  conflict: {
    surface: "bg-danger-bg border-danger",
    title: "text-danger-text",
    meta: "text-danger",
    icon: "⚠",
  },
  slot_violation: {
    surface: "bg-warning-bg border-warning",
    title: "text-warning-text",
    meta: "text-warning",
    icon: "⏰",
  },
  normal: {
    surface: "bg-info-bg border-info",
    title: "text-info-text",
    meta: "text-info",
    icon: "",
  },
};

/** Django's `timetable-session-card.html`: a button that opens the details, and drags. */
function SessionBlock({
  block,
  t,
  onOpen,
}: {
  block: Block;
  t: Translate["t"];
  onOpen: (id: number) => void;
}) {
  const tone = TONES[block.state];
  const style: Vars = {
    "--offset": block.startMinutes,
    "--duration": block.durationMinutes,
    "--lane-start": `${block.laneStart}%`,
    "--lane-width": `${block.laneWidth}%`,
  };
  return (
    /* tessera-lint: native — one per scheduled session (up to ~240) and draggable: a native
       button renders ~10x cheaper than ui-sdk's and leaves dragstart and pointerdown untouched. */
    <button
      type="button"
      className={`timetable-session absolute flex flex-col text-left rounded-md overflow-hidden cursor-pointer border text-xs opacity-85 hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${tone.surface}`}
      draggable
      data-session-pk={block.sessionId}
      data-duration={block.duration}
      data-start-minutes={block.startMinutes}
      data-duration-minutes={block.durationMinutes}
      data-participants-limit={block.participantsLimit}
      data-confirmed={block.confirmed ? "true" : "false"}
      title={block.title}
      style={style}
      onClick={() => onOpen(block.sessionId)}
    >
      <div className="timetable-session-body px-1 py-0.5 flex-1 min-h-0 overflow-hidden">
        <div className={`timetable-session-title font-medium wrap-anywhere ${tone.title}`}>
          {tone.icon}
          {block.confirmed && (
            <span aria-label={t("Schedule confirmed")} title={t("Schedule confirmed")}>
              <Icon icon={lockClosedMini} className="w-3 h-3 inline" />
            </span>
          )}{" "}
          {block.title}
        </div>
        <div
          className={`timetable-session-meta wrap-anywhere ${tone.meta} ${block.durationMinutes <= 32 ? "hidden" : ""}`}
        >
          {block.presenter}
        </div>
        <div
          className={`timetable-session-meta ${tone.meta} ${block.durationMinutes <= 52 ? "hidden" : ""}`}
        >
          {block.duration} min
        </div>
      </div>
    </button>
  );
}

function DayGrid({
  day,
  grid,
  t,
  onOpen,
}: {
  day: Day;
  grid: GridData;
  t: Translate["t"];
  onOpen: (id: number) => void;
}) {
  const style: Vars = { "--grid-extent": day.totalMinutes, "--column-count": day.columns.length };
  return (
    <section
      className="timetable-day-grid bg-bg-secondary"
      style={style}
      data-timetable-day={day.date}
      data-date={day.date}
      data-event-start={day.eventStart}
      data-slot-minutes={grid.slotMinutes}
      data-snap-minutes={grid.snapMinutes}
      data-total-minutes={day.totalMinutes}
      aria-label={day.title}
    >
      <div className="timetable-time-axis bg-bg-secondary shadow-sm">
        {day.timeLabels.map((label) => (
          <div
            key={label.offset}
            className="timetable-time-label absolute left-0 right-0 flex items-center justify-end -translate-y-1/2"
            style={{ "--offset": label.offset } as Vars}
          >
            <span className="text-xs text-neutral-400 font-mono pr-2 leading-none">
              {label.label}
            </span>
          </div>
        ))}
      </div>
      {day.columns.map((column) => (
        <div
          key={column.room?.id ?? "none"}
          className="timetable-column relative border-l border-border"
          role="group"
          aria-label={column.room?.name ?? t("No space")}
          data-space-pk={column.room?.id ?? ""}
          data-capacity={column.room?.capacity ?? undefined}
        >
          {day.timeLabels.map((label) => (
            <div
              key={label.offset}
              className="timetable-slot-line absolute left-0 right-0 border-t border-border"
              style={{ "--offset": label.offset } as Vars}
            />
          ))}
          {column.blocks.map((block) => (
            <SessionBlock key={block.sessionId} block={block} t={t} onOpen={onOpen} />
          ))}
        </div>
      ))}
    </section>
  );
}

function Header({ grid, t }: { grid: GridData; t: Translate["t"] }) {
  return (
    <div className="timetable-day-strip timetable-day-strip-header sticky top-0 z-20 border-b border-neutral-700">
      {grid.days.map((day, dayIndex) => (
        <div key={day.date} className="timetable-day-header">
          <div className="timetable-corner flex items-end justify-end bg-neutral-800 px-2 py-2 text-xs text-neutral-300">
            {dayIndex === 0 ? t("Time") : null}
          </div>
          {grid.days.length > 1 && (
            <h2
              id={`timetable-day-${day.date.replaceAll("-", "")}`}
              className="timetable-day-title flex h-9 items-center border-b border-l border-neutral-700 bg-neutral-900 px-3 text-sm font-semibold text-white"
            >
              {day.title}
            </h2>
          )}
          {grid.groups.map((group, index) => (
            <div
              // NOTE: groups are positional; two branches can share a name.
              // oxlint-disable-next-line react/no-array-index-key
              key={index}
              className="timetable-header-cell border-b border-l border-neutral-700 bg-neutral-900 px-3 py-1 text-center"
              style={{ "--columns": group.span } as Vars}
            >
              <div className="text-xs font-semibold text-white uppercase tracking-wide">
                {group.name || "—"}
              </div>
            </div>
          ))}
          {day.columns.map((column, index) => (
            <div
              key={column.room?.id ?? "none"}
              className="timetable-room-cell flex flex-col justify-center border-l border-neutral-700 bg-neutral-800 px-3 py-2 text-center"
            >
              <div className="text-sm font-medium text-white wrap-anywhere">
                {column.room?.name ?? t("No space")}
              </div>
              {column.room?.capacity ? (
                <div className="text-xs text-neutral-400">{column.room.capacity} cap.</div>
              ) : null}
              {index === 0 && dayIndex === 0 && (
                <div
                  className="timetable-column-resizer"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={t("Column width")}
                  title={t(
                    "Drag, or use the arrow keys, to resize every column. Double-click to reset.",
                  )}
                />
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The room pager: Django moves it with HTMX; here each page is a visit. */
function Pager({
  grid,
  t,
  goTo,
}: {
  grid: GridData;
  t: Translate["t"];
  goTo: (page: number) => void;
}) {
  return (
    <div className="mb-4 flex items-center gap-2">
      <ToolbarLabel htmlFor="timetable-room-page">
        {t("Rooms %(first)s–%(last)s of %(total)s", {
          first: grid.firstSpaceNumber,
          last: grid.lastSpaceNumber,
          total: grid.totalSpaces,
        })}
      </ToolbarLabel>
      <IconButton
        look="plain"
        icon={chevronLeftMini}
        iconClassName="size-4"
        label={t("Previous rooms")}
        disabled={grid.page === 1}
        onClick={() => goTo(grid.page - 1)}
      />
      <Range
        id="timetable-room-page"
        name="room_page"
        min={1}
        max={grid.totalPages}
        step={1}
        defaultValue={grid.page}
        className="w-40 max-w-full"
        onChange={(event) => goTo(Number(event.currentTarget.value))}
      />
      <IconButton
        look="plain"
        icon={chevronRightMini}
        iconClassName="size-4"
        label={t("Next rooms")}
        disabled={grid.page === grid.totalPages}
        onClick={() => goTo(grid.page + 1)}
      />
    </div>
  );
}

/** Django's `timetable-grid.html`: the calendar of every shown day, rooms across, hours down. */
export function Grid({
  grid,
  t,
  hourLink,
  goTo,
  onOpen,
}: {
  grid: GridData;
  t: Translate["t"];
  hourLink: (changes: Record<string, string | null>) => string;
  goTo: (page: number) => void;
  onOpen: (id: number) => void;
}) {
  if (grid.columnsPerDay === 0) {
    return (
      <div className="text-center py-16 text-foreground-muted">
        <p className="text-lg">{t("No rooms for this track.")}</p>
        <p className="text-sm mt-2">{t("Add rooms or select a different track.")}</p>
      </div>
    );
  }
  if (grid.days.length === 0) {
    return (
      <div className="text-center py-16 text-foreground-muted">
        <p className="text-lg">{t("No time slots for this event.")}</p>
        <p className="text-sm mt-2">{t("Add time slots to see the schedule grid.")}</p>
      </div>
    );
  }
  const link = "underline underline-offset-3 decoration-foreground-muted/50 hover:no-underline";
  const tracks = grid.days
    .map(
      () =>
        `var(--timetable-time-column) repeat(${grid.columnsPerDay}, minmax(var(--timetable-column-min), 1fr))`,
    )
    .join(" ");
  const style: Vars = {
    "--day-strip-tracks": tracks,
    "--day-count": grid.days.length,
    "--total-columns": grid.columnsPerDay * grid.days.length,
    "--day-span": grid.columnsPerDay + 1,
  };
  return (
    <>
      {grid.totalPages > 1 && <Pager key={grid.page} grid={grid} t={t} goTo={goTo} />}
      <div className="mb-3 flex items-center gap-2 text-sm text-foreground-muted">
        {grid.canExtendBefore && (
          <a href={hourLink({ earlier: String(grid.extendBeforeHours + 1) })} className={link}>
            {t("Show an earlier hour")}
          </a>
        )}
        {grid.canExtendAfter && (
          <a href={hourLink({ later: String(grid.extendAfterHours + 1) })} className={link}>
            {t("Show a later hour")}
          </a>
        )}
        {(grid.extendBeforeHours > 0 || grid.extendAfterHours > 0) && (
          <a href={hourLink({ earlier: null, later: null })} className={link}>
            {t("Back to the event's hours")}
          </a>
        )}
      </div>
      <div
        className="timetable-calendar max-h-[calc(100dvh-5rem)] overflow-auto overscroll-x-contain border border-border rounded-lg select-none"
        role="region"
        aria-label={t("Schedule")}
        data-timetable-days
        style={style}
      >
        <Header grid={grid} t={t} />
        <div className="timetable-day-strip">
          {grid.days.map((day) => (
            <DayGrid key={day.date} day={day} grid={grid} t={t} onOpen={onOpen} />
          ))}
        </div>
      </div>
    </>
  );
}
