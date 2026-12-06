import { Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";

import {
  availabilityAt,
  isEnded,
  sessionMatches,
  statusAt,
} from "../../../event-page/filters.js";
import type {
  FilterState,
  MatchableSession,
} from "../../../event-page/filters.js";
import { Availability } from "../../../event-page/flags.js";

const decodeAvailability = Schema.decodeUnknownOption(Availability);

const REGION = "#schedule-region";

const SCHEDULE = "[data-compact-schedule], [data-card-schedule]";

type Record = MatchableSession & { readonly id: number };

const isTrue = (element: HTMLElement, name: string) =>
  element.getAttribute(name) === "true";

const timingOf = (surface: HTMLElement) => {
  const { end: slotEnd, sessionEnd, start } = surface.dataset;
  const end = sessionEnd ?? slotEnd;

  return start === undefined || end === undefined
    ? Option.none()
    : Option.some({
        day: surface.dataset.day ?? "",
        endsAt: Date.parse(end),
        hour: surface.dataset.hour ?? "",
        startsAt: Date.parse(start),
      });
};

const availabilityOf = (raw: string | undefined) =>
  Option.getOrElse(decodeAvailability(raw), () => "unavailable" as const);

const recordOf = (surface: HTMLElement): Record => ({
  availability: availabilityOf(surface.dataset.availability),
  description:
    surface.querySelector("[data-session-description]")?.textContent ?? "",
  host: surface.dataset.host ?? "",
  id: Number(surface.dataset.sessionId),
  minAge: Number(surface.dataset.minAge ?? "0"),
  spaceId: surface.dataset.space ?? "",
  tagCategories: surface.dataset.tagCategories ?? "",
  tags: surface.dataset.tags ?? "",
  takesEnrollment: isTrue(surface, "data-takes-enrollment"),
  timing: timingOf(surface),
  title: surface.dataset.title ?? "",
  userBookmarked: isTrue(surface, "data-bookmarked"),
  userEnrolled: isTrue(surface, "data-user-enrolled"),
  userWaiting: isTrue(surface, "data-user-waiting"),
  venueId: surface.dataset.venue ?? "",
});

const surfacesIn = (root: ParentNode) =>
  root.querySelectorAll<HTMLElement>(".session[data-session-id]");

const recordsIn = (root: ParentNode) => {
  const records = new Map<number, Record>();

  for (const surface of surfacesIn(root)) {
    const id = Number(surface.dataset.sessionId);

    if (!records.has(id)) {
      records.set(id, recordOf(surface));
    }
  }

  return records;
};

const setFlag = (element: Element, name: string, on: boolean) => {
  if (element.hasAttribute(name) !== on) {
    element.toggleAttribute(name, on);
  }
};

const setHidden = (element: Element, hidden: boolean) => {
  setFlag(element, "hidden", hidden);
};

const anyShown = (root: Element, selector: string) =>
  [...root.querySelectorAll(selector)].some(
    (element) => !element.hasAttribute("hidden")
  );

const minuteFloor = (now: number) => Math.floor(now / 60_000) * 60_000;

const syncCardSlots = (root: Element, ended: ReadonlySet<number>) => {
  for (const slot of root.querySelectorAll(".time-slot-section[role=group]")) {
    const ids = [...surfacesIn(slot)].map((surface) =>
      Number(surface.dataset.sessionId)
    );

    setFlag(
      slot,
      "data-ended",
      ids.length > 0 && ids.every((id) => ended.has(id))
    );
    setHidden(slot, !anyShown(slot, "[data-session-wrapper]"));
  }
};

const syncLedgerHours = (root: Element) => {
  for (const hour of root.querySelectorAll(
    ".time-slot-section[data-slot-hour]"
  )) {
    setHidden(hour, !anyShown(hour, "[data-session-wrapper]"));
  }
};

const syncDays = (root: Element, folded: ReadonlySet<string>) => {
  for (const day of root.querySelectorAll<HTMLElement>("[data-schedule-day]")) {
    setHidden(day, !anyShown(day, "[data-session-wrapper]"));
  }

  for (const element of root.querySelectorAll<HTMLElement>(
    "[data-schedule-day], [data-day-heading]"
  )) {
    setFlag(element, "data-folded", folded.has(element.dataset.day ?? ""));
  }

  for (const toggle of root.querySelectorAll<HTMLElement>("[data-day-fold]")) {
    const date = foldDateOf(toggle);
    toggle.setAttribute("aria-expanded", folded.has(date) ? "false" : "true");
  }
};

const syncBar = (root: Element, roomsDay: string) => {
  const bar = root.querySelector<HTMLElement>("[data-room-lanes-day-current]");

  const heading =
    roomsDay === ""
      ? null
      : root.querySelector<HTMLElement>(
          `[data-lane-day-heading][data-day="${roomsDay}"]`
        );

  if (bar === null || heading === null) {
    return;
  }

  bar.dataset.foldDay = heading.dataset.laneDayHeading ?? "0";

  for (const part of ["data-day-name", "data-day-date"]) {
    const target = bar.querySelector(`[${part}]`);
    const source = heading.querySelector(`[${part}]`);

    if (target !== null && source !== null) {
      target.textContent = source.textContent;
    }
  }
};

export const foldDateOf = (toggle: HTMLElement): string => {
  const index = toggle.dataset.foldDay;

  if (index !== undefined) {
    return (
      document.querySelector<HTMLElement>(`[data-lane-day-heading="${index}"]`)
        ?.dataset.day ?? ""
    );
  }

  return (
    toggle.closest<HTMLElement>("[data-schedule-day], [data-day-heading]")
      ?.dataset.day ?? ""
  );
};

export type Projection = Readonly<{
  filters: FilterState;
  folded: readonly string[];
  now: number;
  roomsDay: string;
}>;

export const projectSchedule = (projection: Projection) => {
  const region = document.querySelector(REGION);
  const schedule = region?.querySelector(SCHEDULE) ?? null;

  if (region === null || schedule === null) {
    return 0;
  }

  const { filters, now } = projection;
  const records = recordsIn(schedule);
  const visible = new Set<number>();
  const ended = new Set<number>();

  for (const record of records.values()) {
    if (sessionMatches({ filters, now, session: record })) {
      visible.add(record.id);
    }

    if (isEnded(record, now)) {
      ended.add(record.id);
    }
  }

  for (const surface of surfacesIn(schedule)) {
    const record = records.get(Number(surface.dataset.sessionId));

    if (record !== undefined) {
      setFlag(surface, "data-ended", ended.has(record.id));
      surface.dataset.status = statusAt(record, now);
      surface.dataset.availabilityNow = availabilityAt(record, now);
    }

    const wrapper = surface.closest("[data-session-wrapper]");

    if (wrapper !== null && record !== undefined) {
      setHidden(wrapper, !visible.has(record.id));
    }
  }

  syncCardSlots(schedule, ended);
  syncLedgerHours(schedule);
  syncDays(schedule, new Set(projection.folded));
  syncBar(schedule, projection.roomsDay);

  if (schedule instanceof HTMLElement && schedule.dataset.now !== undefined) {
    schedule.dataset.now = String(minuteFloor(now));
  }

  return visible.size;
};

export const scheduleView = () =>
  document.querySelector<HTMLElement>("[data-compact-schedule]")?.dataset
    .view ?? "list";

const fetchScheduleHtml = (href: string) =>
  HttpClient.get(href, { headers: { accept: "text/html" } }).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) => response.text),
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.RequestInit, {
      credentials: "same-origin",
    }),
    Effect.option
  );

const replaceSchedule = (html: string) => {
  const parsed = new DOMParser().parseFromString(html, "text/html");

  const next = parsed.querySelector("[data-compact-schedule]");
  const current = document.querySelector("[data-compact-schedule]");

  if (next === null || current === null) {
    return false;
  }

  current.replaceWith(document.adoptNode(next));

  return true;
};

export const swapSchedule = (href: string) =>
  fetchScheduleHtml(href).pipe(
    Effect.map((html) => Option.isSome(html) && replaceSchedule(html.value))
  );
