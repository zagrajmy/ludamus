import type { Copy } from "./protocol";

export const locale = () => document.documentElement.lang || "pl";

type Counted = "members" | "moderatedRooms" | "presence" | "reactionCount" | "unreadCount";

export function counted(copy: Copy, key: Counted, count: number) {
  const rule = new Intl.PluralRules(locale()).select(count);
  const form = rule === "one" ? "One" : rule === "few" ? "Few" : "Many";
  return copy[`${key}${form}`].replace("%(count)s", String(count));
}

export const number = (value: number) => new Intl.NumberFormat(locale()).format(value);

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0);

const capitalized = (text: string) => text.charAt(0).toLocaleUpperCase(locale()) + text.slice(1);

export function clock(time: number) {
  return new Intl.DateTimeFormat(locale(), { hour: "numeric", minute: "2-digit" }).format(time);
}

export function when(time: number, now = Date.now()) {
  const days = Math.round((startOfDay(now) - startOfDay(time)) / DAY);
  if (days === 0) return clock(time);
  if (Math.abs(days) === 1) {
    const relative = new Intl.RelativeTimeFormat(locale(), { numeric: "auto" });
    return `${relative.format(-days, "day")}, ${clock(time)}`;
  }
  const options: Intl.DateTimeFormatOptions =
    Math.abs(days) < 7 ? { weekday: "long" } : { day: "numeric", month: "long", weekday: "long" };
  return `${new Intl.DateTimeFormat(locale(), options).format(time)}, ${clock(time)}`;
}

export const moment = (time: number, now = Date.now()) => capitalized(when(time, now));

export function ago(time: number, now = Date.now()) {
  const minutes = Math.round((now - time) / MINUTE);
  const relative = new Intl.RelativeTimeFormat(locale(), { numeric: "auto", style: "short" });
  if (minutes < 60) return relative.format(-Math.max(0, minutes), "minute");
  if (startOfDay(time) === startOfDay(now))
    return relative.format(-Math.round(minutes / 60), "hour");
  const days = Math.round((startOfDay(now) - startOfDay(time)) / DAY);
  const options: Intl.DateTimeFormatOptions =
    days < 7 ? { weekday: "short" } : { day: "numeric", month: "short" };
  return new Intl.DateTimeFormat(locale(), options).format(time);
}

export const fullTime = (time: number) =>
  new Intl.DateTimeFormat(locale(), { dateStyle: "long", timeStyle: "short" }).format(time);
