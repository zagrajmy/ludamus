import { useSyncExternalStore } from "react";

import type { Mark } from "./generated/Mark";

import { sessionAttributes, type Session } from "./components/event/schedule";

/** Django's `session-bookmarks.ts`: one state per session, shared by every copy of it. */
export type { Mark };

const marks = new Map<number, Mark>();
const seeded = new WeakMap<Session, Mark>();
const listeners = new Set<() => void>();
const inFlight = new Set<number>();
let version = 0;

const seed = (session: Session): Mark => {
  let mark = seeded.get(session);
  if (mark === undefined) {
    mark = { bookmarked: session.data["data-bookmarked"] === "true", count: session.bookmarks };
    seeded.set(session, mark);
  }
  return mark;
};

const markOf = (session: Session): Mark => marks.get(session.id) ?? seed(session);

function paint(session: Session, mark: Mark) {
  marks.set(session.id, mark);
  // The filters read the session's attributes; the flag follows the click.
  sessionAttributes(session)["data-bookmarked"] = String(mark.bookmarked);
  version += 1;
  for (const listener of listeners) {
    listener();
  }
  document.dispatchEvent(new CustomEvent("session:bookmark-changed"));
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useBookmark = (session: Session): Mark =>
  useSyncExternalStore(
    subscribe,
    () => markOf(session),
    () => seed(session),
  );

/** Bumps when any bookmark flips, so a filter on bookmarks can re-run. */
export const useBookmarksVersion = (): number =>
  useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );

const xsrfToken = () =>
  decodeURIComponent(document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]*)/)?.[1] ?? "");

const isState = (value: unknown): value is Mark =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Mark).bookmarked === "boolean" &&
  typeof (value as Mark).count === "number";

export async function toggleBookmark(session: Session): Promise<void> {
  if (inFlight.has(session.id)) {
    return;
  }
  const previous = markOf(session);
  inFlight.add(session.id);
  paint(session, {
    bookmarked: !previous.bookmarked,
    count: previous.count + (previous.bookmarked ? -1 : 1),
  });
  try {
    const response = await fetch(`/session/${session.id}/bookmark/`, {
      headers: { "X-XSRF-TOKEN": xsrfToken() },
      method: "POST",
      signal: AbortSignal.timeout(8000),
    });
    // Only a signed-in page renders the toggle, so a 401 means the session ended after it
    // loaded: sign in again and come back to this page.
    if (response.status === 401) {
      paint(session, previous);
      const next = encodeURIComponent(globalThis.location.pathname + globalThis.location.search);
      globalThis.location.assign(`/crowd/auth0/do/login?next=${next}`);
      return;
    }
    if (!response.ok) {
      throw new Error(`Bookmark toggle failed: ${response.status}`);
    }
    const data: unknown = await response.json();
    if (!isState(data)) {
      throw new TypeError("Bookmark toggle: unexpected response");
    }
    paint(session, data);
  } catch (error) {
    paint(session, previous);
    console.error(error);
  } finally {
    inFlight.delete(session.id);
  }
}
