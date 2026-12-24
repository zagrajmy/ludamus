import type { Translate } from "./i18n";

export type TimetableTab = "timetable" | "log" | "overview" | "problems" | "confirmations";

/** Django's `_timetable_tabs.html`: the schedule's sub-pages, one of them current. */
export function timetableTabs(t: Translate["t"], slug: string, active: TimetableTab) {
  const base = `/panel/event/${slug}/timetable`;
  const tabs: [TimetableTab, string, string][] = [
    ["timetable", `${base}/`, t("Schedule")],
    ["log", `${base}/log/`, t("Activity Log")],
    ["overview", `${base}/overview/`, t("Organizer Overview")],
    ["problems", `${base}/problems/`, t("Problems")],
    ["confirmations", `${base}/confirmations/`, t("Confirmations")],
  ];
  return tabs.map(([key, href, label]) => ({ key, href, label, active: key === active }));
}
