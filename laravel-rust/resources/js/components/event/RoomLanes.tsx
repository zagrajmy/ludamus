import type { CSSProperties } from "react";

import { useT } from "../../i18n";
import { Avatar } from "../Avatar";
import { AgeMark, CompactAvailability } from "./Availability";
import { HourRail } from "./Ledger";
import {
  compareRooms,
  type Day,
  type Placed,
  placedByDay,
  type Session,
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
  placedByDay(sessions, days).forEach((placed, dayIndex) => {
    if (placed.length === 0) {
      return;
    }
    if (rows.length > 0) {
      rows.push({ kind: "seam", day: days[dayIndex] });
    }
    rows.push(...foldLulls(rowWindows(placed), bookings));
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
  return { rows, cells: placeConflicts(cells) };
}

const track = (row: Row) => {
  if (row.kind === "seam") {
    return "var(--row-track)";
  }
  if (row.kind === "fold") {
    return "var(--row-track-fold)";
  }
  const minutes = Math.round((row.end - row.start) / MINUTE);
  return `minmax(calc(var(--row-track-unit) * ${minutes} / 60), auto)`;
};

function TileCard({ cell, onOpen }: { cell: Cell; onOpen: (session: Session) => void }) {
  const { session } = cell;
  const style: CSSProperties = {
    gridColumn: cell.column,
    gridRow: `${cell.rowStart} / span ${cell.span}`,
    width: `${100 / cell.lanes}%`,
    marginInlineStart: `${(100 / cell.lanes) * cell.lane}%`,
  };
  return (
    <div
      className="justify-self-start p-0.5"
      style={style}
      data-room-lanes-cell=""
      data-tile-col={cell.column - 1}
      data-tile-row={cell.rowStart}
      data-tile-span={cell.span}
    >
      <article className="h-full min-w-0" data-session-wrapper="" data-session-card={session.id}>
        <div
          className="session group/tile relative flex h-full flex-col gap-1 rounded-xl border border-border pb-1 bg-bg-secondary p-2 transition-colors hover:border-neutral-300 dark:hover:border-neutral-600 data-ended:opacity-65 data-ended:hover:opacity-100"
          {...session.data}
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
                <Avatar name={session.host} url={session.hostAvatar} size="size-5" />
              </span>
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
          </div>
        </div>
      </article>
    </div>
  );
}

const COLLAPSED = " room-lanes-collapsed";

function Head({
  rooms,
  day,
  shown,
}: {
  rooms: Room[];
  day: Day | undefined;
  shown: (column: number) => boolean;
}) {
  const { t } = useT();
  return (
    <div className="room-lanes-head border-b border-border/60">
      {day !== undefined && (
        <div className="sticky left-0 w-fit px-2 py-1 text-sm font-bold uppercase tracking-wide text-foreground-secondary">
          {day.name}{" "}
          <span className="text-xs font-medium normal-case tracking-normal text-foreground-muted">
            {day.date}
          </span>
        </div>
      )}
      <div className="room-lanes-grid">
        <div className="room-lanes-corner z-10 bg-background text-[0.625rem] font-semibold uppercase tracking-widest text-foreground-muted px-1 py-1.5 text-right flex items-end justify-end sticky left-0">
          {t("Time")}
        </div>
        {rooms.map((room, index) => {
          const repeated = index > 0 && rooms[index - 1].venueId === room.venueId;
          return (
            <div
              key={room.spaceId}
              className={`room-lanes-head-cell px-2 py-1.5${shown(index + 2) ? "" : COLLAPSED}`}
              style={{ gridColumn: index + 2 }}
              data-lane-col={index + 1}
            >
              <div
                className={`min-h-[1lh] wrap-anywhere text-pretty text-[0.625rem] font-semibold uppercase tracking-widest text-foreground-muted ${repeated ? "invisible" : ""}`}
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
      </div>
    </div>
  );
}

function TimeRow({
  row,
  gridRow,
  anchor,
  collapsed,
}: {
  row: Window;
  gridRow: number;
  anchor: boolean;
  collapsed: boolean;
}) {
  const whole = row.start === row.hour;
  return (
    <>
      <div
        className={`room-lanes-time sticky left-0 z-40 bg-background pr-1 text-right text-[0.7rem] font-bold tabular-nums text-foreground-muted${collapsed ? COLLAPSED : ""}`}
        style={{ gridRow, gridColumn: 1 }}
        data-lane-row={gridRow}
      >
        {whole && timeLabel(row.start)}
      </div>
      <div
        className={`room-lanes-line border-t border-border/60 ${whole ? "" : "room-lanes-line-cut"}`}
        style={{ gridRow }}
      >
        {anchor && (
          <span
            className="time-slot-section block h-full scroll-mt-40"
            id={`slot-${row.hour}`}
            aria-hidden="true"
          />
        )}
      </div>
    </>
  );
}

/** Django's rooms layout: a column per room, the hours down the side, each session one tile. */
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
  const rooms = roomsOf(sessions);
  const { rows, cells } = layout(sessions, days, rooms);
  const startingAt = new Map<number, Cell[]>();
  for (const cell of cells) {
    if (visible.has(cell.session.id)) {
      startingAt.set(cell.rowStart, [...(startingAt.get(cell.rowStart) ?? []), cell]);
    }
  }
  // Django collapses the hour rows and room columns a filter empties.
  const filtered = visible.size < sessions.length;
  const coveredRows = new Set<number>();
  const usedColumns = new Set<number>();
  for (const cell of cells) {
    if (visible.has(cell.session.id)) {
      usedColumns.add(cell.column);
      for (let row = cell.rowStart; row < cell.rowStart + cell.span; row += 1) {
        coveredRows.add(row);
      }
    }
  }
  const rowShown = (gridRow: number) => !filtered || coveredRows.has(gridRow);
  const columnShown = (column: number) => !filtered || usedColumns.has(column);
  const anchored = new Set<number>();
  const railSlots = placedByDay(sessions, days).map((placed) =>
    slotsOf(placed.filter((item) => visible.has(item.session.id))),
  );
  return (
    <section className="breakout flex items-start sm:gap-1" aria-label={t("Rooms schedule")}>
      <div
        className="room-lanes min-w-0 flex-1 bg-background overflow-x-auto"
        style={{ "--rooms": rooms.length } as CSSProperties}
      >
        <Head rooms={rooms} day={days[0]} shown={columnShown} />
        <div
          className="room-lanes-grid room-lanes-body"
          style={{
            gridTemplateRows: rows
              .map((row, index) =>
                row.kind === "time" && !rowShown(index + 1) ? "0px" : track(row),
              )
              .join(" "),
          }}
        >
          {days[0] !== undefined && (
            <h3 className="sr-only">
              {days[0].name} {days[0].date}
            </h3>
          )}
          {rows.map((row, index) => {
            const gridRow = index + 1;
            if (row.kind === "seam") {
              return (
                <h3
                  key={`seam-${row.day.key}`}
                  className="sticky left-0 w-fit self-end px-2 pt-4 pb-1 text-sm font-bold uppercase tracking-wide text-foreground-secondary"
                  style={{ gridRow, gridColumn: "1 / -1" }}
                >
                  {row.day.name}{" "}
                  <span className="text-xs font-medium normal-case tracking-normal text-foreground-muted">
                    {row.day.date}
                  </span>
                </h3>
              );
            }
            if (row.kind === "fold") {
              return [
                <div
                  key={`fold-axis-${row.start}`}
                  className="room-lanes-time sticky left-0 z-40 bg-background pr-1 text-right text-[0.7rem] font-bold tabular-nums text-foreground-muted"
                  style={{ gridRow, gridColumn: 1 }}
                >
                  {timeLabel(row.start)}
                </div>,
                <div
                  key={`fold-${row.start}`}
                  className="room-lanes-line"
                  data-row-track="fold"
                  style={{ gridRow }}
                >
                  <span className="room-lanes-fold-label px-2 text-[0.625rem] font-semibold text-foreground-muted">
                    {t("Nothing new until %(until)s", { until: timeLabel(row.end) })}
                  </span>
                </div>,
              ];
            }
            const starting = startingAt.get(gridRow) ?? [];
            const anchor = starting.length > 0 && !anchored.has(row.hour);
            if (anchor) {
              anchored.add(row.hour);
            }
            return [
              <TimeRow
                key={`row-${row.start}`}
                row={row}
                gridRow={gridRow}
                anchor={anchor}
                collapsed={!rowShown(gridRow)}
              />,
              ...starting.map((cell) => (
                <TileCard key={cell.session.id} cell={cell} onOpen={onOpen} />
              )),
            ];
          })}
        </div>
      </div>
      <HourRail days={days} slots={railSlots} />
    </section>
  );
}
