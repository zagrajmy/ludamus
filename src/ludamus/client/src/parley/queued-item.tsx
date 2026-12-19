import { MessageScroller } from "@shadcn/react/message-scroller";
import { useEffect, useState } from "react";

import type { Queued } from "./outbox-store";
import type { Bootstrap } from "./protocol";

import { fullTime } from "./format";
import { MessageBody } from "./message-item";

// NOTE: the look of tessera_button's "link" variant at size sm
// (templatetags/tessera/button.py), which this client cannot render.
const LINK_BUTTON =
  "cursor-pointer whitespace-nowrap rounded-sm text-xs text-foreground-muted underline decoration-foreground-muted/40 underline-offset-3 transition-colors hover:text-primary hover:decoration-current focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

// NOTE: no retry where this person may no longer write.
type Choices = { discard: () => void; retry: (() => void) | null };

// A message the room takes within this long never says it was on its way.
const SLOW_MS = 1000;

// Whether a message has waited long enough to say so: offline at once,
// online after SLOW_MS.
function useDelayed(since: number, offline: boolean): boolean {
  const [slow, setSlow] = useState(() => Date.now() - since >= SLOW_MS);
  useEffect(() => {
    if (slow) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS - (Date.now() - since));
    return () => clearTimeout(timer);
  }, [since, slow]);
  return offline || slow;
}

// Under a refused message, the ways out: send it again, or let it go.
function Refused({ copy, discard, retry }: Choices & { copy: Bootstrap["copy"] }) {
  return (
    <p className="mt-1 flex items-center gap-3 text-xs">
      <span className="text-danger-text">{copy.notSent}</span>
      {retry !== null && (
        <button className={LINK_BUTTON} onClick={retry} type="button">
          {copy.retry}
        </button>
      )}
      <button className={LINK_BUTTON} onClick={discard} type="button">
        {copy.discardMessage}
      </button>
    </p>
  );
}

// Under a queued message: what went wrong and the ways out, or, while it
// waits, why. Offline, the wait is news at once; online, only once it drags
// on, so a message the room takes at once looks sent from the start.
function QueuedNote({
  choices,
  copy,
  item,
  offline,
}: {
  choices: Choices;
  copy: Bootstrap["copy"];
  item: Queued;
  offline: boolean;
}) {
  const delayed = useDelayed(item.createdAt, offline);
  if (item.refusal !== null) return <Refused copy={copy} {...choices} />;
  if (!delayed) return null;
  return (
    <p className="mt-1 text-xs text-foreground-muted" data-waiting>
      {offline ? copy.waitingToSend : copy.sending}
    </p>
  );
}

// One's own message still in this browser's outbox: waiting for the
// connection, on its way, or turned down by the room.
export function QueuedItem({
  choices,
  copy,
  first,
  item,
  nameOf,
  offline,
  userId,
}: {
  choices: Choices;
  copy: Bootstrap["copy"];
  first: boolean;
  item: Queued;
  nameOf: (id: string) => string;
  offline: boolean;
  userId: string;
}) {
  return (
    <MessageScroller.Item
      className={`group flex flex-col items-end px-3 ${first ? "mt-3" : "mt-0.5"}`}
      messageId={`queued:${item.nonce}`}
      scrollAnchor
    >
      <p
        className="max-w-[78%] min-w-0 rounded-[1.125rem] bg-coral-700 px-3 py-2 text-[0.9375rem] leading-snug wrap-anywhere whitespace-pre-wrap text-white group-has-data-waiting:opacity-70"
        title={fullTime(item.createdAt)}
      >
        <MessageBody message={item} nameOf={nameOf} own userId={userId} />
      </p>
      <QueuedNote choices={choices} copy={copy} item={item} offline={offline} />
    </MessageScroller.Item>
  );
}
