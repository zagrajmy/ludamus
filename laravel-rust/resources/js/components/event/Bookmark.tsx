import { usePage } from "@inertiajs/react";

import type { Session } from "./schedule";

import { toggleBookmark, useBookmark } from "../../bookmarks";
import { useT } from "../../i18n";
import { Icon } from "../Icon";
import { bookmarkOutline, bookmarkSolid } from "../icons";

const TOGGLE =
  "before:inset-0 before:-inset-y-2.5 before:absolute before:bg-transparent icon-btn icon-btn-clear relative z-20 shrink-0 self-center border border-transparent hover:border-border hover:bg-bg-tertiary gap-0.75 pointer-events-auto";
const CORAL = "text-coral-600 dark:text-coral-400";

/**
 * Django's `_bookmark`: a toggle for a signed-in viewer, a read-only count for a visitor, and
 * nothing where there is neither, so quiet sessions carry no "0".
 */
export function Bookmark({ session, wrapper }: { session: Session; wrapper: string }) {
  const { t, n } = useT();
  const signedIn = usePage<{ signedIn: boolean }>().props.signedIn;
  const { bookmarked, count } = useBookmark(session);
  if (signedIn) {
    return (
      <span className={`bookmark-affordance print:hidden ${wrapper}`}>
        {/* tessera-lint: native — one per session on the public schedule; Django's `_bookmark` is
            a plain button, and a ui-sdk toggle per session triples the server render's cost. */}
        <button
          type="button"
          data-bookmark-toggle=""
          data-session-id={session.id}
          aria-pressed={bookmarked}
          onClick={() => void toggleBookmark(session)}
          className={`${TOGGLE}${bookmarked ? ` ${CORAL}` : ""}`}
        >
          <Icon
            icon={bookmarked ? bookmarkSolid : bookmarkOutline}
            className="shrink-0 align-middle size-4"
          />
          <span className="sr-only">{t("Bookmark session")}</span>
          <span
            data-bookmark-count=""
            className={`text-xs tabular-nums${count === 0 ? " hidden" : ""}`}
          >
            {count}
          </span>
        </button>
      </span>
    );
  }
  if (count === 0) {
    return null;
  }
  return (
    <span className={`bookmark-affordance print:hidden ${wrapper}`}>
      <span className="relative z-20 inline-flex shrink-0 items-center self-center gap-0.75 p-1.5 text-xs text-foreground-secondary">
        <Icon icon={bookmarkOutline} className="shrink-0 align-middle size-4" />
        <span className="tabular-nums" aria-hidden="true">
          {count}
        </span>
        <span className="sr-only">
          {n("Bookmarked by %(counter)s person", "Bookmarked by %(counter)s people", count, {
            counter: count,
          })}
        </span>
      </span>
    </span>
  );
}
