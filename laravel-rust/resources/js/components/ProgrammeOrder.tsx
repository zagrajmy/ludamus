import { usePage } from "@inertiajs/react";
import { type DragEvent, type KeyboardEvent, useRef, useState } from "react";

import type { ProgrammeSpace as Row } from "../generated/ProgrammeSpace";

import { Pressable } from "../tessera/Button";
import { Icon } from "./Icon";
import { bars3Outline, calendarDaysOutline, mapPinMini, userMini } from "./icons";

type Translate = (msgid: string) => string;

function fill(template: string, values: Record<string, string>) {
  return Object.entries(values).reduce(
    (text, [key, value]) => text.replaceAll(`%(${key})s`, value),
    template,
  );
}

/** Django's `event/_session_location.html` without links: the room keeps its width last. */
export function LocationCrumbs({ path }: { path: string[] }) {
  return (
    <span className="flex min-w-0 items-baseline" title={path.join(" > ")}>
      {path.map((name, index) => (
        // oxlint-disable-next-line react/no-array-index-key
        <span key={index} className="contents">
          {index > 0 && (
            <span aria-hidden="true" className="shrink-0 whitespace-pre">
              {" > "}
            </span>
          )}
          <span
            className={`truncate ${index === path.length - 1 ? "min-w-0" : "min-w-[3ch] shrink-[100000]"}`}
          >
            {name}
          </span>
        </span>
      ))}
    </span>
  );
}

/** Django's `_programme_space_order.html`: scheduled rooms as one flat, reorderable list. */
export function ProgrammeOrder({ rows, base, t }: { rows: Row[]; base: string; t: Translate }) {
  const token = (usePage().props.csrfToken ?? "") as string;
  const [order, setOrder] = useState(rows);
  const [status, setStatus] = useState("");
  const dragged = useRef<number | null>(null);
  const movable = order.length > 1;

  // One save at a time, in the order of the moves: the server keeps the last order it gets.
  const saving = useRef<Promise<void>>(Promise.resolve());
  const save = (next: Row[]) => {
    saving.current = saving.current.then(() => post(next));
    return saving.current;
  };
  const post = async (next: Row[]) => {
    try {
      const response = await fetch(`${base}/do/reorder-programme`, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-CSRFToken": token,
        },
        body: JSON.stringify({ space_ids: next.map((row) => row.id) }),
      });
      if (response.ok) return;
    } catch (error) {
      console.warn("Programme order: the request did not reach the server.", error);
    }
    // NOTE: a refused save leaves the new order on screen; the next move posts the whole
    // order again, so it lands then.
    setStatus(t("Could not save the programme order. Reload the page to see the saved one."));
  };

  const announce = (next: Row[], moved: Row) =>
    setStatus(
      t("__name__ moved to position __position__ of __count__.")
        .replace("__name__", moved.name)
        .replace("__position__", String(next.indexOf(moved) + 1))
        .replace("__count__", String(next.length)),
    );

  const move = (from: number, to: number): Row[] | null => {
    const moved = order[from];
    if (moved === undefined || to < 0 || to >= order.length || from === to) return null;
    const next = order.filter((_, index) => index !== from);
    next.splice(to, 0, moved);
    setOrder(next);
    return next;
  };

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const moved = order[index];
    const next = move(index, event.key === "ArrowUp" ? index - 1 : index + 1);
    if (next === null || moved === undefined) return;
    announce(next, moved);
    void save(next);
  };

  const onDragOver = (event: DragEvent<HTMLLIElement>, index: number) => {
    const from = dragged.current;
    if (from === null || from === index) return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const below = event.clientY >= rect.top + rect.height / 2;
    const to = below ? (from < index ? index : index + 1) : from < index ? index - 1 : index;
    if (move(from, to) !== null) dragged.current = to;
  };

  const onDragEnd = () => {
    const at = dragged.current;
    dragged.current = null;
    const moved = at === null ? undefined : order[at];
    if (moved === undefined) return;
    announce(order, moved);
    void save(order);
  };

  if (order.length === 0) {
    return (
      <div className="py-8 text-center">
        <div className="mb-4">
          <Icon icon={calendarDaysOutline} className="mx-auto size-12 text-foreground-muted" />
        </div>
        <p className="text-foreground-muted">
          {t("No scheduled rooms yet. Assign a session to a room and it will appear here.")}
        </p>
      </div>
    );
  }
  return (
    <div>
      {movable && (
        <p className="mb-4 text-sm text-foreground-muted">
          {t(
            "Drag scheduled rooms into the order participants should see across the timetable. This does not change their physical nesting.",
          )}
        </p>
      )}
      <ul className="divide-y divide-border" aria-label={t("Programme room order")}>
        {order.map((row, index) => (
          <li
            key={row.id}
            className="flex items-center gap-3 py-3 first:pt-0 last:pb-0"
            draggable={movable}
            aria-posinset={index + 1}
            aria-setsize={order.length}
            onDragStart={() => {
              dragged.current = index;
            }}
            onDragOver={(event) => onDragOver(event, index)}
            onDrop={(event) => event.preventDefault()}
            onDragEnd={onDragEnd}
          >
            {movable ? (
              <Pressable
                className="icon-btn icon-btn-clear shrink-0 cursor-grab text-foreground-muted active:cursor-grabbing"
                aria-label={fill(t("Reorder %(name)s in the programme — use the arrow keys"), {
                  name: row.name,
                })}
                onKeyDown={(event) => onKeyDown(event, index)}
              >
                <Icon icon={bars3Outline} className="size-4" />
              </Pressable>
            ) : (
              <Icon icon={mapPinMini} className="size-4 shrink-0 text-foreground-muted" />
            )}
            <div className="min-w-0 flex-1">
              <p className="flex min-w-0 font-medium text-foreground">
                <LocationCrumbs path={row.path} />
              </p>
              {row.tracks.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {row.tracks.map((track) => (
                    <span
                      key={track.name}
                      className={`max-w-full truncate rounded-full px-2 py-0.5 text-xs font-medium ${track.tone}`}
                      title={track.name}
                    >
                      {track.name}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
      {movable && (
        <p className="sr-only" aria-live="polite">
          {status}
        </p>
      )}
    </div>
  );
}

function PathSample({ path, t }: { path: string[]; t: Translate }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-200"
        aria-hidden="true"
      >
        <Icon icon={userMini} className="size-4" />
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5">
        <span className="font-medium text-foreground">{t("Programme host")}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-sm text-foreground-muted">
          <Icon icon={mapPinMini} className="size-4 shrink-0 opacity-80 max-[400px]:hidden" />
          <LocationCrumbs path={path} />
        </span>
      </div>
    </div>
  );
}

/** Django's `_venue_path_previews.html`: the longest scheduled path at modal widths. */
export function VenuePathPreviews({
  path,
  t,
  n,
}: {
  path: string[];
  t: Translate;
  n: (singular: string, plural: string, count: number) => string;
}) {
  const label = path.join(" > ");
  const length = [...label].length;
  const frame = "rounded-xl border border-border bg-bg-secondary px-6 py-4 shadow-sm";
  const caption = "mb-2 text-xs font-semibold uppercase tracking-wide text-foreground-muted";
  return (
    <section className="mt-8 border-t border-border pt-6" aria-labelledby="location-preview-title">
      <div className="mb-5">
        <h2 id="location-preview-title" className="text-lg font-semibold text-foreground">
          {t("Longest scheduled location")}
        </h2>
        <p className="mt-1 text-sm text-foreground-muted">
          {n(
            "This path is %(path_count)s character long and the hardest one to fit in session details. Shorter room names make the whole location readable on phones.",
            "This path is %(path_count)s characters long and the hardest one to fit in session details. Shorter room names make the whole location readable on phones.",
            length,
          ).replace("%(path_count)s", String(length))}
        </p>
        <p className="mt-2 break-words text-sm font-medium text-foreground">{label}</p>
      </div>
      <div className="space-y-6">
        <figure className="min-w-0">
          <figcaption className={caption}>{t("Phone modal · 390 px viewport")}</figcaption>
          <div className="overflow-x-auto pb-1">
            <div
              className={`w-[min(calc(390px-0.5rem),100%)] ${frame}`}
              role="group"
              aria-label={t("Phone modal preview")}
            >
              <PathSample path={path} t={t} />
            </div>
          </div>
        </figure>
        <figure className="min-w-0">
          <figcaption className={caption}>{t("Desktop modal · 800 px wide")}</figcaption>
          <div className="overflow-x-auto pb-1">
            <div className={`w-200 ${frame}`} role="group" aria-label={t("Desktop modal preview")}>
              <PathSample path={path} t={t} />
            </div>
          </div>
        </figure>
      </div>
    </section>
  );
}
