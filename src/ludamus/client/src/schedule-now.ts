import { eventTimeZone, programmeDate, programmeDayStartHour } from "./event-time";
import { embeddedJson } from "./json";

const MINUTE_MS = 60_000;

const availabilityTerms = () => {
  const terms: Record<string, string> = embeddedJson("#session-availability");
  return terms;
};

const eventClock = (at: number) => {
  const timeZone = eventTimeZone();
  if (!timeZone) return "";
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    hourCycle: "h23",
    minute: "2-digit",
    timeZone,
  }).format(at);
};

const setTime = (marker: HTMLElement, text: string) => {
  const time = marker.querySelector<HTMLElement>("[data-now-time]");
  if (time) time.textContent = text;
};

const placeInGrid = (at: number) => {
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

const shownRows = () =>
  [...document.querySelectorAll<HTMLElement>(".session-grid [data-session-wrapper]")].filter(
    (row) => !row.closest("[hidden]"),
  );

const rowInstant = (row: HTMLElement, field: "end" | "start") =>
  Date.parse(row.querySelector<HTMLElement>(".session")?.dataset[field] ?? "");

const placeInList = (at: number) => {
  const seam = document.querySelector<HTMLElement>("[data-schedule-now]");
  if (!seam) return;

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
  const isToday = (row: HTMLElement) =>
    row.closest<HTMLElement>("[data-schedule-day]")?.dataset.day === today;
  const lastStartedToday = started.findLast(isToday);
  const firstToday = rows.find(isToday);
  setTime(seam, eventClock(at));
  if (lastStartedToday) lastStartedToday.after(seam);
  else if (firstToday) firstToday.before(seam);
  else lastStarted.after(seam);
  seam.hidden = false;
};

const markEnded = (at: number) => {
  const ended = availabilityTerms().ENDED;
  let marked = false;
  for (const session of document.querySelectorAll<HTMLElement>(
    ".session[data-session-end]:not([data-ended])",
  )) {
    const end = Date.parse(session.dataset.sessionEnd ?? "");
    if (Number.isNaN(end) || end > at) continue;
    session.dataset.ended = "";
    if (ended) session.dataset.status = ended;
    marked = true;
  }
  if (marked) document.dispatchEvent(new CustomEvent("schedule:ended"));
};

let observedGrid: HTMLElement | null = null;
let layoutObserver: ResizeObserver | null = null;

const observeGridLayout = () => {
  const grid = document.querySelector<HTMLElement>(".room-lanes-body");
  if (grid === observedGrid) return;
  layoutObserver?.disconnect();
  observedGrid = grid;
  if (grid) layoutObserver?.observe(grid);
};

const place = () => {
  observeGridLayout();
  const at = Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;
  markEnded(at);
  placeInGrid(at);
  placeInList(at);
};

layoutObserver = new ResizeObserver(place);

let ticking: ReturnType<typeof setTimeout> | undefined;
const queueNextMinute = () => {
  if (ticking) clearTimeout(ticking);
  ticking = setTimeout(
    () => {
      place();
      queueNextMinute();
    },
    MINUTE_MS - (Date.now() % MINUTE_MS),
  );
};

const start = () => {
  place();
  queueNextMinute();
};

start();
document.body.addEventListener("htmx:afterSwap", start);
globalThis.addEventListener("pageshow", start);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) start();
});
document.addEventListener("schedule:filtered", () => queueMicrotask(place));
