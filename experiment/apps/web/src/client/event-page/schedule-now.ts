import { DateTime } from "effect";

const DAY_MS = 24 * 60 * 60 * 1000;

const scheduleRoot = () =>
  document.querySelector<HTMLElement>("[data-compact-schedule]");

const eventTimeZone = () => scheduleRoot()?.dataset.eventTimeZone;

const programmeDayStartHour = () =>
  Number(scheduleRoot()?.dataset.dayStartsAt ?? 0);

export const programmeDate = (
  options: Readonly<{
    at: number;
    dayStartHour: number;
    timeZone: string | undefined;
  }>
) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    month: "2-digit",
    timeZone: options.timeZone,
    year: "numeric",
  }).formatToParts(options.at);

  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((candidate) => candidate.type === type)?.value ?? 0);

  const midnight = Date.UTC(part("year"), part("month") - 1, part("day"));

  const opened =
    part("hour") >= options.dayStartHour ? midnight : midnight - DAY_MS;

  return DateTime.formatIso(DateTime.makeUnsafe(opened)).slice(0, 10);
};

const eventClock = (at: number) => {
  const timeZone = eventTimeZone();

  return timeZone === undefined
    ? ""
    : new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        hourCycle: "h23",
        minute: "2-digit",
        timeZone,
      }).format(at);
};

const setHidden = (element: HTMLElement, hidden: boolean) => {
  if (element.hidden !== hidden) {
    element.hidden = hidden;
  }
};

const setTime = (marker: HTMLElement, text: string) => {
  const time = marker.querySelector<HTMLElement>("[data-now-time]");

  if (time !== null && time.textContent !== text) {
    time.textContent = text;
  }
};

const placeInGrid = (at: number) => {
  const marker = document.querySelector<HTMLElement>("[data-room-lanes-now]");

  if (marker === null) {
    return;
  }

  for (const line of document.querySelectorAll<HTMLElement>(
    "[data-row-start]"
  )) {
    const start = Date.parse(line.dataset.rowStart ?? "");
    const end = Date.parse(line.dataset.rowEnd ?? "");
    const overlay = marker.parentElement;

    if (
      !line.classList.contains("room-lanes-collapsed") &&
      !Number.isNaN(start) &&
      !Number.isNaN(end) &&
      at >= start &&
      at < end &&
      overlay !== null
    ) {
      const row = line.getBoundingClientRect();
      const overlayTop = overlay.getBoundingClientRect().top;
      marker.style.top = `${row.top - overlayTop + row.height * ((at - start) / (end - start))}px`;
      setTime(marker, eventClock(at));
      setHidden(marker, false);

      return;
    }
  }

  setHidden(marker, true);
};

const shownRows = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      ".session-grid [data-session-wrapper]"
    ),
  ].filter((row) => row.closest("[hidden]") === null);

const rowInstant = (row: HTMLElement, field: "end" | "start") =>
  Date.parse(row.querySelector<HTMLElement>(".session")?.dataset[field] ?? "");

const ledgerSeam = (root: HTMLElement) => {
  const existing = document.querySelector<HTMLElement>("[data-schedule-now]");

  if (existing !== null) {
    return existing;
  }

  const seam = document.createElement("div");
  seam.className = "schedule-now-line";
  seam.dataset.scheduleNow = "";
  seam.hidden = true;

  const pill = document.createElement("span");
  pill.className =
    "schedule-now-pill rounded-full bg-primary px-1.5 text-[0.625rem] font-bold tabular-nums leading-[1.1rem] text-white absolute top-0 start-0.5 -translate-y-1/2";

  const label = document.createElement("span");
  label.className = "sr-only";
  label.textContent = root.dataset.nowLabel ?? "";

  const time = document.createElement("span");
  time.dataset.nowTime = "";

  pill.append(label, " ", time);
  seam.append(pill);

  return seam;
};

const placeInList = (at: number) => {
  const root = scheduleRoot();

  if (root === null || root.querySelector(".room-lanes") !== null) {
    return;
  }

  const seam = ledgerSeam(root);
  const rows = shownRows();
  const started = rows.filter((row) => rowInstant(row, "start") <= at);
  const lastStarted = started.at(-1);
  const upcoming = rows.some((row) => rowInstant(row, "start") > at);
  const running = started.some((row) => at < rowInstant(row, "end"));

  if (lastStarted === undefined || (!upcoming && !running)) {
    setHidden(seam, true);

    return;
  }

  const today = programmeDate({
    at,
    dayStartHour: programmeDayStartHour(),
    timeZone: eventTimeZone(),
  });

  const isToday = (row: HTMLElement) =>
    row.closest<HTMLElement>("[data-schedule-day]")?.dataset.day === today;

  const lastStartedToday = started.findLast(isToday);
  const firstToday = rows.find(isToday);
  setTime(seam, eventClock(at));

  if (lastStartedToday !== undefined) {
    lastStartedToday.after(seam);
  } else if (firstToday === undefined) {
    lastStarted.after(seam);
  } else {
    firstToday.before(seam);
  }

  setHidden(seam, false);
};

const place = () => {
  const at = Number(scheduleRoot()?.dataset.now);

  if (Number.isFinite(at)) {
    placeInGrid(at);
    placeInList(at);
  }
};

export const startScheduleNow = (signal: AbortSignal) => {
  const grid = document.querySelector<HTMLElement>(".room-lanes-body");
  const observer = new ResizeObserver(place);

  if (grid !== null) {
    observer.observe(grid);
  }

  const root = scheduleRoot();
  const changes = new MutationObserver(place);

  if (root !== null) {
    changes.observe(root, {
      attributeFilter: ["hidden", "data-folded", "data-now", "class"],
      attributes: true,
      subtree: true,
    });
  }

  place();
  globalThis.addEventListener("pageshow", place, { signal });
  document.addEventListener(
    "schedule:filtered",
    () => {
      queueMicrotask(place);
    },
    { signal }
  );
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();
      changes.disconnect();
      document.querySelector("[data-schedule-now]")?.remove();
    },
    { once: true }
  );
};
