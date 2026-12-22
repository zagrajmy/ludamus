import { memo, useLayoutEffect, useMemo, useRef } from "react";

import { useT } from "../../i18n";
import { mountRoomLanes } from "../../room-lanes";
import { Pressable } from "../../tessera/Button";
import { Avatar } from "../Avatar";
import { GuildMark } from "../GuildMark";
import { Icon } from "../Icon";
import { chevronDownMini } from "../icons";
import { AgeMark, CompactAvailability } from "./Availability";
import { Bookmark } from "./Bookmark";
import { HourRail, scheduleClock } from "./Ledger";
import {
  compareRooms,
  type Day,
  type Placed,
  placedByDay,
  type Session,
  sessionAttributes,
  slotsOf,
} from "./schedule";
import { SessionLink } from "./SessionLink";

const MINUTE = 60;
const HOUR = 60 * MINUTE;
/** Django's `FOLD_MIN_MINUTES`: a quiet stretch this long is drawn as one thin band. */
const FOLD_SECONDS = 180 * MINUTE;

type Room = { spaceId: number; name: string; venueId: number; venueName: string };

type Window = { hour: number; start: number; end: number };

type Row = { kind: "seam"; day: Day } | ({ kind: "time" | "fold" } & Window);

/** A session as one span of the grid: the whole agenda item, not the per-day pieces the ledger clips. */
type Booking = { session: Session; start: number; end: number };

type Cell = {
  session: Session;
  column: number;
  rowStart: number;
  span: number;
  lane: number;
  lanes: number;
};

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Warsaw",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const timeLabel = (seconds: number) => clock.format(new Date(seconds * 1000));

function roomsOf(sessions: Session[]): Room[] {
  const rooms: Room[] = [];
  const seen = new Set<number>();
  for (const session of [...sessions].sort(compareRooms)) {
    if (!seen.has(session.spaceId)) {
      seen.add(session.spaceId);
      rooms.push({
        spaceId: session.spaceId,
        name: session.room,
        venueId: session.venueId,
        venueName: session.venueName,
      });
    }
  }
  return rooms;
}

/** Django's `_row_windows`: whole hours from the day's first, cut again where a piece starts or ends. */
function rowWindows(placed: Placed[]): Window[] {
  const dayEnd = Math.max(...placed.map(({ tile }) => tile.end));
  const marks = [Math.min(...placed.map(({ tile }) => tile.hour))];
  while (marks[marks.length - 1] < dayEnd) {
    marks.push(marks[marks.length - 1] + HOUR);
  }
  const cuts = [...new Set(placed.flatMap(({ tile }) => [tile.start, tile.end]))].sort(
    (left, right) => left - right,
  );
  const windows: Window[] = [];
  for (let index = 0; index < marks.length - 1; index += 1) {
    const mark = marks[index];
    const next = marks[index + 1];
    const edges = [mark, ...cuts.filter((cut) => mark < cut && cut < next), next];
    for (let edge = 0; edge < edges.length - 1; edge += 1) {
      windows.push({ hour: mark, start: edges[edge], end: edges[edge + 1] });
    }
  }
  return windows;
}

/** Django's `_fold_lulls`: an hour where no booking starts or ends is quiet; a long quiet run folds. */
function foldLulls(windows: Window[], bookings: Booking[]): Row[] {
  const starts = new Set(bookings.map((booking) => booking.start));
  const ends = new Set(bookings.map((booking) => booking.end));
  const busyHours = new Set(
    windows
      .filter((window) => starts.has(window.start) || ends.has(window.end))
      .map((window) => window.hour),
  );
  const rows: Row[] = [];
  let run: Window[] = [];
  const flush = () => {
    const first = run[0];
    const last = run[run.length - 1];
    if (first === undefined || last === undefined) {
      return;
    }
    const length = run.reduce((total, window) => total + window.end - window.start, 0);
    if (!busyHours.has(first.hour) && length >= FOLD_SECONDS) {
      rows.push({ kind: "fold", hour: first.hour, start: first.start, end: last.end });
    } else {
      rows.push(...run.map((window) => ({ kind: "time" as const, ...window })));
    }
    run = [];
  };
  for (const window of windows) {
    if (run.length > 0 && busyHours.has(run[0].hour) !== busyHours.has(window.hour)) {
      flush();
    }
    run.push(window);
  }
  flush();
  return rows;
}

const byStartThenTitle = (left: Cell, right: Cell) =>
  left.session.start - right.session.start ||
  left.session.end - right.session.end ||
  left.session.title.toLowerCase().localeCompare(right.session.title.toLowerCase()) ||
  left.session.id - right.session.id;

/** Django's `_place_conflicting_tiles`: overlapping tiles in one column split it into lanes. */
function placeConflicts(cells: Cell[]): Cell[] {
  const byColumn = new Map<number, Cell[]>();
  for (const cell of cells) {
    byColumn.set(cell.column, [...(byColumn.get(cell.column) ?? []), cell]);
  }
  const placed: Cell[] = [];
  for (const columnCells of byColumn.values()) {
    const components: Cell[][] = [];
    let component: Cell[] = [];
    let componentEnd = 0;
    for (const cell of [...columnCells].sort(byStartThenTitle)) {
      if (component.length > 0 && cell.rowStart >= componentEnd) {
        components.push(component);
        component = [];
      }
      component.push(cell);
      componentEnd = Math.max(componentEnd, cell.rowStart + cell.span);
    }
    components.push(component);
    for (const conflict of components) {
      const laneEnds: number[] = [];
      const laned = conflict.map((cell) => {
        const free = laneEnds.findIndex((laneEnd) => laneEnd <= cell.rowStart);
        const lane = free === -1 ? laneEnds.length : free;
        laneEnds[lane] = cell.rowStart + cell.span;
        return { ...cell, lane };
      });
      placed.push(...laned.map((cell) => ({ ...cell, lanes: laneEnds.length })));
    }
  }
  return placed.sort(
    (left, right) =>
      left.rowStart - right.rowStart ||
      left.column - right.column ||
      left.session.start - right.session.start ||
      left.session.end - right.session.end ||
      left.lane - right.lane ||
      byStartThenTitle(left, right),
  );
}

/** Django's `build_room_lanes`: one axis for the event, each booking spanning every row it covers. */
function layout(sessions: Session[], days: Day[], rooms: Room[]) {
  const columns = new Map(rooms.map((room, index) => [room.spaceId, index + 2]));
  const bookings: Booking[] = sessions.flatMap((session) => {
    const first = session.tiles[0];
    const last = session.tiles[session.tiles.length - 1];
    return first === undefined || last === undefined
      ? []
      : [{ session, start: first.start, end: last.end }];
  });
  const rows: Row[] = [];
  const rowDays: number[] = [];
  const shownDays: Day[] = [];
  placedByDay(sessions, days).forEach((placed, dayIndex) => {
    if (placed.length === 0) {
      return;
    }
    const index = shownDays.length;
    shownDays.push(days[dayIndex]);
    if (rows.length > 0) {
      rows.push({ kind: "seam", day: days[dayIndex] });
      rowDays.push(index);
    }
    const dayRows = foldLulls(rowWindows(placed), bookings);
    rows.push(...dayRows);
    rowDays.push(...dayRows.map(() => index));
  });
  const cells = bookings.flatMap(({ session, start, end }) => {
    const covered = rows.flatMap((row, index) =>
      row.kind !== "seam" && row.start < end && row.end > start ? [index] : [],
    );
    const first = covered[0];
    const last = covered[covered.length - 1];
    if (first === undefined || last === undefined) {
      return [];
    }
    const column = columns.get(session.spaceId) ?? 2;
    return [{ session, column, rowStart: first + 1, span: last - first + 1, lane: 0, lanes: 1 }];
  });
  return { rows, rowDays, shownDays, cells: placeConflicts(cells) };
}

const localParts = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Warsaw",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/** An instant as Django's `|date:'c'` prints it: the event's wall clock with its UTC offset. */
const isoOf = (seconds: number) => {
  const parts = Object.fromEntries(
    localParts.formatToParts(new Date(seconds * 1000)).map((part) => [part.type, part.value]),
  );
  const wall = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
  const offset = Math.round((Date.parse(`${wall}Z`) - seconds * 1000) / MINUTE / 1000);
  const sign = offset < 0 ? "-" : "+";
  const pad = (value: number) => String(Math.floor(Math.abs(value))).padStart(2, "0");
  return `${wall}${sign}${pad(offset / 60)}:${pad(offset % 60)}`;
};

const trackOf = (row: Row) => {
  if (row.kind === "seam") {
    return "0";
  }
  if (row.kind === "fold") {
    return "fold";
  }
  return String(Math.max(1, Math.round((row.end - row.start) / MINUTE)));
};

/**
 * Django's nonced `<style>` in `_room_lanes.html`: tiles and lines are placed by their data
 * attributes, so room-lanes.ts can move a tile (repack a conflict) by rewriting them.
 */
function placementRules(rows: Row[], cells: Cell[], rooms: Room[]): string {
  const lengths = [
    ...new Set(rows.flatMap((row) => (row.kind === "time" ? [Number(trackOf(row))] : []))),
  ].sort((left, right) => left - right);
  const unique = (values: number[]) => [...new Set(values)].sort((left, right) => left - right);
  return [
    `.room-lanes{--rooms:${rooms.length};--rows:${rows.length};${lengths
      .map(
        (minutes) =>
          `--row-track-${minutes}:minmax(calc(var(--row-track-unit) * ${minutes} / 60),auto);`,
      )
      .join("")}}`,
    `.room-lanes-body{grid-template-rows:${rows
      .map((row) => `var(--row-track-${trackOf(row)},var(--row-track))`)
      .join(" ")}}`,
    ...rooms.map(
      (_, index) =>
        `[data-lane-col="${index + 1}"],[data-tile-col="${index + 1}"]{grid-column:${index + 2}}`,
    ),
    ...rows.map(
      (_, index) =>
        `[data-lane-row="${index + 1}"]{grid-row:${index + 1}}[data-tile-row="${index + 1}"]{grid-row-start:${index + 1}}`,
    ),
    ...unique(cells.map((cell) => cell.span)).map(
      (span) => `[data-tile-span="${span}"]{grid-row-end:span ${span}}`,
    ),
    ...unique(cells.map((cell) => cell.lanes)).map(
      (lanes) => `[data-tile-lanes="${lanes}"]{width:calc(100% / ${lanes})}`,
    ),
    ...unique(cells.map((cell) => cell.lane)).map(
      (lane) => `[data-tile-lane="${lane}"]{transform:translateX(calc(${lane} * 100%))}`,
    ),
  ].join("\n");
}

/** Django's `components/day-fold-toggle.html`; room-lanes.ts folds the day it names. */
function DayToggle({ day, bar = false }: { day: Day; bar?: boolean }) {
  return (
    <Pressable
      className="inline-flex items-center gap-2 rounded-md px-2 py-1 text-left text-sm font-bold uppercase tracking-wide text-foreground-secondary transition-colors hover:bg-foreground/5 hover:text-foreground active:scale-100!"
      data-day-fold=""
      data-room-lanes-day-current={bar ? "" : undefined}
      data-fold-day={bar ? "0" : undefined}
      aria-expanded="true"
    >
      <span className="flex items-baseline gap-2">
        <span data-day-name="">{day.name}</span>{" "}
        <span
          className="text-xs font-medium normal-case tracking-normal text-foreground-muted"
          data-day-date=""
        >
          {day.date}
        </span>
      </span>
      <span className="day-fold-chevron ms-auto text-foreground-muted print:hidden">
        <Icon icon={chevronDownMini} className="w-4 h-4" />
      </span>
    </Pressable>
  );
}

function Head({ rooms, day }: { rooms: Room[]; day: Day }) {
  const { t } = useT();
  return (
    <div className="sticky top-14 z-30 border-b border-border/60 bg-background">
      <div className="room-lanes-day-current border-b border-border/60 bg-background">
        <DayToggle day={day} bar />
      </div>
      <div className="room-lanes-head scrollview-fade-x-8" data-room-lanes-head="">
        <div className="room-lanes-corner z-10 bg-background text-[0.625rem] font-semibold uppercase tracking-widest text-foreground-muted px-1 py-1.5 text-right flex items-end justify-end text-box-trim-both">
          {t("Time")}
        </div>
        <div className="room-lanes-grid">
          {rooms.map((room, index) => {
            const startsGroup = index === 0 || rooms[index - 1].venueId !== room.venueId;
            return (
              <div
                key={room.spaceId}
                className="room-lanes-head-cell px-2 py-1.5"
                data-lane-col={index + 1}
                data-lane-group={room.venueId}
              >
                <div
                  className={`min-h-[1lh] wrap-anywhere text-pretty text-[0.625rem] font-semibold uppercase tracking-widest text-foreground-muted${startsGroup ? "" : " invisible"}`}
                  data-lane-group-label=""
                >
                  {room.venueName}
                </div>
                <div
                  className="wrap-anywhere text-pretty text-xs font-bold uppercase tracking-wide text-foreground-secondary"
                  aria-hidden="true"
                >
                  {room.spaceId === 0 ? t("No space") : room.name}
                </div>
                <span className="sr-only" id={`room-lane-room-${index + 1}`}>
                  {[room.venueName, room.name].filter(Boolean).join(", ")}
                </span>
              </div>
            );
          })}
          {rooms.map((room, index) => (
            <div
              key={`rule-${room.spaceId}`}
              className="room-lanes-rule room-lanes-head-rule"
              data-lane-col={index + 1}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

const TileCard = memo(function TileCard({
  cell,
  hidden,
  onOpen,
}: {
  cell: Cell;
  hidden: boolean;
  onOpen: (session: Session) => void;
}) {
  const { session } = cell;
  return (
    <div
      className="justify-self-start p-0.5"
      data-room-lanes-cell=""
      data-tile-col={cell.column - 1}
      data-tile-row={cell.rowStart}
      data-tile-span={cell.span}
      data-tile-lane={cell.lane}
      data-tile-lanes={cell.lanes}
    >
      <article
        className="h-full min-w-0"
        hidden={hidden}
        data-session-wrapper=""
        data-session-card={session.id}
      >
        <div
          className="session group/tile relative flex h-full flex-col gap-1 rounded-xl border border-border pb-1 bg-bg-secondary p-2 transition-colors hover:border-neutral-300 dark:hover:border-neutral-600 data-ended:opacity-65 data-ended:hover:opacity-100"
          {...sessionAttributes(session)}
        >
          <SessionLink
            session={session}
            onOpen={onOpen}
            className="rounded-xl"
            describedBy={`room-lane-room-${cell.column - 1}`}
          />
          <h4
            className="w-fit text-sm font-semibold leading-snug text-foreground wrap-anywhere text-pretty"
            data-morph="title"
          >
            {session.title}
          </h4>
          {session.host !== "" && (
            <div className="flex min-w-0 items-center gap-0.75 text-xs text-foreground-muted">
              <span className="shrink-0">
                <Avatar
                  name={session.host}
                  url={session.hostAvatar}
                  size="size-5"
                  flagged={session.hostFlagged}
                />
              </span>
              <GuildMark guild={session.guild} size="size-4" className="relative" />
              <span className="truncate">{session.host}</span>
            </div>
          )}
          <span className="truncate text-xs tabular-nums text-foreground-muted">
            {`${session.startLabel}–${session.endLabel}`}
            <AgeMark minAge={session.minAge} />
          </span>
          <div className="mt-auto flex items-center justify-between gap-2 pt-0.5 text-xs">
            <span className="min-w-0 truncate text-foreground-muted">
              <CompactAvailability session={session} />
            </span>
            <Bookmark session={session} wrapper="shrink-0" />
          </div>
        </div>
      </article>
    </div>
  );
});

/**
 * Django's rooms layout (`_room_lanes.html`): a column per room, the hours down the side, each
 * session one tile. Every tile stays rendered and a filter hides its session, as Django's
 * session-filters does; room-lanes.ts then collapses the emptied tracks and repacks conflicts.
 */
export function RoomLanes({
  sessions,
  days,
  visible,
  onOpen,
}: {
  sessions: Session[];
  days: Day[];
  visible: Set<number>;
  onOpen: (session: Session) => void;
}) {
  const { t } = useT();
  const root = useRef<HTMLDivElement>(null);
  const model = useMemo(() => {
    const rooms = roomsOf(sessions);
    const { rows, rowDays, shownDays, cells } = layout(sessions, days, rooms);
    // Django's `opens_slot`: one #slot-<hour> per hour that starts anything, on its first row.
    const anchors = new Map<number, number>();
    const opened = new Set<number>();
    const starting = new Map<number, Cell[]>();
    for (const cell of cells) {
      starting.set(cell.rowStart, [...(starting.get(cell.rowStart) ?? []), cell]);
    }
    rows.forEach((row, index) => {
      if (row.kind === "time" && starting.has(index + 1) && !opened.has(row.hour)) {
        opened.add(row.hour);
        anchors.set(index + 1, row.hour);
      }
    });
    return {
      rooms,
      rows,
      rowDays,
      shownDays,
      starting,
      anchors,
      opened,
      rules: placementRules(rows, cells, rooms),
    };
  }, [sessions, days]);
  // Bound before the grid's first paint, so the script's track writes join that frame's style and
  // layout pass instead of forcing a second one. Event.tsx defers this grid behind the tab, so the
  // pass is not part of the click.
  useLayoutEffect(() => {
    if (root.current === null) {
      return undefined;
    }
    const unmount = mountRoomLanes(root.current);
    document.dispatchEvent(new CustomEvent("schedule:filtered"));
    return unmount;
  }, [model]);

  const { rooms, rows, rowDays, shownDays, starting, anchors, opened, rules } = model;
  const firstDay = shownDays[0];
  // The scrubber's hours, kept to those the grid anchors (a night session is one tile here).
  const railSlots = placedByDay(sessions, days).map((placed) =>
    slotsOf(placed.filter((item) => visible.has(item.session.id))).filter((slot) =>
      opened.has(slot.hour),
    ),
  );
  if (firstDay === undefined) {
    return null;
  }
  return (
    <div ref={root} className="breakout flex items-start sm:gap-1" {...scheduleClock}>
      <style>{rules}</style>
      <div
        className="room-lanes min-w-0 flex-1 bg-background"
        data-rooms={rooms.length}
        data-rows={rows.length}
      >
        <Head rooms={rooms} day={firstDay} />
        <div className="room-lanes-scroll-shell">
          <div
            className="room-lanes-scroll scrollview-fade-x-16 overflow-x-auto overflow-y-clip overscroll-x-contain"
            data-room-lanes-scroll=""
            tabIndex={0}
            role="region"
            aria-label={t("Rooms schedule")}
          >
            <div className="room-lanes-grid room-lanes-body">
              <h3
                className="sr-only"
                data-day-heading=""
                data-lane-day-heading="0"
                data-day={firstDay.key}
              >
                <span data-day-name="">{firstDay.name}</span>{" "}
                <span data-day-date="">{firstDay.date}</span>
              </h3>
              {rows.map((row, index) => {
                const gridRow = index + 1;
                const day = rowDays[index];
                if (row.kind === "seam") {
                  return (
                    <div
                      key={`seam-${row.day.key}`}
                      className="room-lanes-day"
                      data-day-heading=""
                      data-lane-day-heading={day}
                      data-lane-row={gridRow}
                      data-lane-day={day}
                      data-day={row.day.key}
                    >
                      <h3 className="sticky left-0 py-1 text-sm font-bold uppercase tracking-wide text-foreground-secondary">
                        <DayToggle day={row.day} />
                      </h3>
                    </div>
                  );
                }
                const cut = row.kind === "time" && row.start !== row.hour;
                const anchor = anchors.get(gridRow);
                return [
                  <div
                    key={`axis-${row.start}`}
                    className="room-lanes-time sticky left-0 z-40 bg-background pr-1 text-right text-[0.7rem] font-bold tabular-nums text-foreground-muted"
                    data-lane-row={gridRow}
                    data-lane-day={day}
                  >
                    {!cut && timeLabel(row.start)}
                  </div>,
                  <div
                    key={`line-${row.start}`}
                    className={`room-lanes-line${index === 0 ? "" : " border-t border-border/60"}${cut ? " room-lanes-line-cut" : ""}`}
                    data-lane-row={gridRow}
                    data-lane-day={day}
                    data-row-track={trackOf(row)}
                    data-row-start={isoOf(row.start)}
                    data-row-end={isoOf(row.end)}
                  >
                    {row.kind === "fold" && (
                      <span className="room-lanes-fold-label px-2 text-[0.6rem] font-semibold uppercase tracking-widest text-foreground-muted">
                        {t("Nothing new until %(until)s", { until: timeLabel(row.end) })}
                      </span>
                    )}
                    {anchor !== undefined && (
                      <span
                        className="time-slot-section block h-full scroll-mt-40"
                        id={`slot-${anchor}`}
                        data-slot-hour={anchor}
                        aria-hidden="true"
                      />
                    )}
                  </div>,
                  ...(starting.get(gridRow) ?? []).map((cell) => (
                    <TileCard
                      key={cell.session.id}
                      cell={cell}
                      hidden={!visible.has(cell.session.id)}
                      onOpen={onOpen}
                    />
                  )),
                ];
              })}
              {rooms.map((room, index) => (
                <div
                  key={`rule-${room.spaceId}`}
                  className="room-lanes-rule"
                  data-lane-col={index + 1}
                />
              ))}
            </div>
          </div>
          <div className="room-lanes-overlays" data-room-lanes-overlays="">
            <div className="room-lanes-now" data-room-lanes-now="" aria-hidden="true" hidden>
              <div className="schedule-now-line">
                <span className="schedule-now-pill rounded-full bg-primary px-1.5 text-[0.625rem] font-bold tabular-nums leading-[1.1rem] text-white absolute top-0 start-[3px] -translate-y-1/2">
                  <span className="sr-only">{t("Now")}</span> <span data-now-time="" />
                </span>
              </div>
            </div>
          </div>
        </div>
        <div
          className="sticky bottom-(--toolbar-cover) z-30 overflow-x-auto overscroll-x-contain bg-background"
          data-room-lanes-foot=""
          aria-hidden="true"
          tabIndex={-1}
        >
          <div className="room-lanes-grid h-px" />
        </div>
      </div>
      <HourRail days={days} slots={railSlots} />
    </div>
  );
}
