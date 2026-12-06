import { MessageScroller } from "@shadcn/react/message-scroller";

import type { Queued } from "./outbox";
import type { Bootstrap } from "./protocol";

import { fullTime } from "./format";
import { MessageBody } from "./message-item";

const TEXT_ACTION =
  "rounded font-medium text-foreground-secondary underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-border-focus";

type Choices = { discard: () => void; retry: () => void };

// Under a refused message, the ways out: send it again, or let it go.
function Refused({ copy, discard, retry }: Choices & { copy: Bootstrap["copy"] }) {
  return (
    <p className="mt-1 flex items-center gap-3 text-xs">
      <span className="text-danger-text">{copy.notSent}</span>
      <button className={TEXT_ACTION} onClick={retry} type="button">
        {copy.retry}
      </button>
      <button className={TEXT_ACTION} onClick={discard} type="button">
        {copy.discardMessage}
      </button>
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
  const waiting = item.refusal === null;
  return (
    <MessageScroller.Item
      className={`flex flex-col items-end px-3 ${first ? "mt-3" : "mt-0.5"}`}
      messageId={`queued:${item.nonce}`}
      scrollAnchor
    >
      <p
        className="max-w-[78%] min-w-0 rounded-[1.125rem] bg-coral-700 px-3 py-2 text-[0.9375rem] leading-snug wrap-anywhere whitespace-pre-wrap text-white data-[waiting=true]:opacity-70"
        data-waiting={waiting}
        title={fullTime(item.createdAt)}
      >
        <MessageBody message={item} nameOf={nameOf} own userId={userId} />
      </p>
      {waiting ? (
        <p className="mt-1 text-xs text-foreground-muted">
          {offline ? copy.waitingToSend : copy.sending}
        </p>
      ) : (
        <Refused copy={copy} {...choices} />
      )}
    </MessageScroller.Item>
  );
}
