// Django's `schedule-now.ts`: the "this is now" rule across both compact layouts, and the
// dimming of what it has passed. It works on the rendered DOM, as Django's does, because the
// ledger's seam moves between rows React owns: the seam itself is made here, outside React, and
// only ever sits after a row, never in place of one.

const MINUTE_MS = 60_000;

export const eventTimeZone = (): string | undefined =>
  document.querySelector<HTMLElement>("[data-event-time-zone]")?.dataset.eventTimeZone;

export const programmeDayStartHour = (): number =>
  Number(document.querySelector<HTMLElement>("[data-day-starts-at]")?.dataset.dayStartsAt ?? 0);

// Django's `programmeDate`: the programme day holding an instant, read off the zone's wall clock.
export const programmeDate = (
  at: number,
  timeZone: string | undefined,
  dayStartHour: number,
): string => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    ...(timeZone ? { timeZone } : {}),
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    month: "2-digit",
    year: "numeric",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((candidate) => candidate.type === type)?.value ?? 0);
  const midnight = Date.UTC(part("year"), part("month") - 1, part("day"));
  const opened = part("hour") >= dayStartHour ? midnight : midnight - 24 * 60 * 60 * 1000;
  return new Date(opened).toISOString().slice(0, 10);
};

const eventClock = (at: number): string => {
  const timeZone = eventTimeZone();
  if (!timeZone) return "";
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    timeZone,
  }).format(at);
};

const setTime = (marker: HTMLElement, text: string): void => {
  const time = marker.querySelector<HTMLElement>("[data-now-time]");
  if (time) time.textContent = text;
};

/** Django's `_schedule_now_marker.html`, with the label the page's locale gives it. */
export const nowPill = (label: string, placement: string): HTMLSpanElement => {
  const pill = document.createElement("span");
  pill.className = `schedule-now-pill rounded-full bg-primary px-1.5 text-[0.625rem] font-bold tabular-nums leading-[1.1rem] text-white ${placement}`;
  const said = document.createElement("span");
  said.className = "sr-only";
  said.textContent = label;
  const time = document.createElement("span");
  time.dataset.nowTime = "";
  pill.append(said, " ", time);
  return pill;
};

// The rooms grid: the line belongs to the row whose band contains now, at the share of that
// band the minutes have run through.
const placeInGrid = (at: number): void => {
  const marker = document.querySelector<HTMLElement>("[data-room-lanes-now]");
  if (!marker) return;
  for (const line of document.querySelectorAll<HTMLElement>("[data-row-start]")) {
    if (line.classList.contains("room-lanes-collapsed")) continue;
    const start = Date.parse(line.dataset.rowStart ?? "");
    const end = Date.parse(line.dataset.rowEnd ?? "");
    if (Number.isNaN(start) || Number.isNaN(end) || at < start || at >= end) continue;
    const overlay = marker.parentElement;
    if (!overlay) return;
    const row = line.getBoundingClientRect();
    const overlayTop = overlay.getBoundingClientRect().top;
    marker.style.top = `${row.top - overlayTop + row.height * ((at - start) / (end - start))}px`;
    setTime(marker, eventClock(at));
    marker.hidden = false;
    return;
  }
  marker.hidden = true;
};

// A row a filter took out is gone or [hidden]; a folded day hides its panel and still counts:
// the programme has begun whether or not yesterday is open on screen.
const shownRows = (): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>(".session-grid [data-session-wrapper]")].filter(
    (row) => !row.closest("[hidden]:not([data-day-panel])"),
  );

const rowInstant = (row: HTMLElement, field: "end" | "start"): number =>
  Date.parse(row.querySelector<HTMLElement>(".session")?.dataset[field] ?? "");

// The ledger: the seam sits between what has started and what has not, in the programme day
// holding now.
const placeInList = (seam: HTMLElement, at: number): void => {
  const rows = shownRows();
  const started = rows.filter((row) => rowInstant(row, "start") <= at);
  const lastStarted = started.at(-1);
  const upcoming = rows.some((row) => rowInstant(row, "start") > at);
  const running = started.some((row) => at < rowInstant(row, "end"));
  if (!lastStarted || (!upcoming && !running)) {
    seam.hidden = true;
    return;
  }
  const today = programmeDate(at, eventTimeZone(), programmeDayStartHour());
  const isToday = (row: HTMLElement): boolean =>
    row.closest<HTMLElement>("[data-schedule-day]")?.dataset.day === today;
  const lastStartedToday = started.findLast(isToday);
  const firstToday = rows.find(isToday);
  setTime(seam, eventClock(at));
  if (lastStartedToday) lastStartedToday.after(seam);
  else if (firstToday) firstToday.before(seam);
  else lastStarted.after(seam);
  seam.hidden = false;
};

// What is over reads as over; only ever marks, so the served state is the floor.
const markEnded = (at: number): void => {
  let marked = false;
  for (const session of document.querySelectorAll<HTMLElement>(
    ".session[data-session-end]:not([data-ended])",
  )) {
    const end = Date.parse(session.dataset.sessionEnd ?? "");
    if (Number.isNaN(end) || end > at) continue;
    session.dataset.ended = "";
    session.dataset.status = "ended";
    marked = true;
  }
  // SAFETY: the page answers schedule:ended with a re-filter, which fires schedule:filtered and
  // re-enters place(); firing on a mark-nothing pass would loop.
  if (marked) document.dispatchEvent(new CustomEvent("schedule:ended"));
};

/** Starts the clock on the schedule; the returned function stops it and takes the seam away. */
export const mountScheduleNow = (label: string): (() => void) => {
  const listeners = new AbortController();
  const { signal } = listeners;
  const seam = document.createElement("div");
  seam.className = "schedule-now-line";
  seam.dataset.scheduleNow = "";
  seam.hidden = true;
  seam.append(nowPill(label, "absolute top-0 start-0.5 -translate-y-1/2"));

  const place = (): void => {
    const at = Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
    markEnded(at);
    placeInGrid(at);
    if (document.querySelector(".session-grid [data-session-wrapper]")) {
      placeInList(seam, at);
    } else {
      seam.remove();
    }
  };

  const layout = new ResizeObserver(place);
  const observeGrid = (): void => {
    layout.disconnect();
    const grid = document.querySelector<HTMLElement>(".room-lanes-body");
    if (grid) layout.observe(grid);
  };

  let ticking: ReturnType<typeof setTimeout> | undefined;
  const queueNextMinute = (): void => {
    clearTimeout(ticking);
    ticking = setTimeout(
      () => {
        place();
        queueNextMinute();
      },
      MINUTE_MS - (Date.now() % MINUTE_MS),
    );
  };
  const start = (): void => {
    observeGrid();
    place();
    queueNextMinute();
  };

  start();
  // A page restored from the back/forward cache resumes with the clock it was frozen with.
  globalThis.addEventListener("pageshow", start, { signal });
  document.addEventListener(
    "visibilitychange",
    () => {
      if (!document.hidden) start();
    },
    { signal },
  );
  document.addEventListener(
    "schedule:filtered",
    () => {
      queueMicrotask(() => {
        observeGrid();
        place();
      });
    },
    { signal },
  );
  return () => {
    listeners.abort();
    clearTimeout(ticking);
    layout.disconnect();
    seam.remove();
  };
};
