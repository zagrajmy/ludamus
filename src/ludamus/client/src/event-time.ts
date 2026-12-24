export const eventTimeZone = () =>
  document.querySelector<HTMLElement>("[data-event-time-zone]")?.dataset.eventTimeZone;

export const programmeDayStartHour = () =>
  Number(document.querySelector<HTMLElement>("[data-day-starts-at]")?.dataset.dayStartsAt ?? 0);

export const programmeDate = (at: number, timeZone: string | undefined, dayStartHour: number) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
    month: "2-digit",
    timeZone: timeZone || undefined,
    year: "numeric",
  }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((candidate) => candidate.type === type)?.value ?? 0);
  const midnight = Date.UTC(part("year"), part("month") - 1, part("day"));
  const opened = part("hour") >= dayStartHour ? midnight : midnight - 24 * 60 * 60 * 1000;
  return new Date(opened).toISOString().slice(0, 10);
};
