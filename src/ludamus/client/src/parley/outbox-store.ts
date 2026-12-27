import { attempt } from "../attempt";
import { isNumber, isRecord, isText, type Json, type JsonRecord } from "../json";

export type Queued = {
  body: string;
  createdAt: number;
  mentions: string[];
  nonce: string;
  refusal: string | null;
};

const PREFIX = "parley.outbox.";

// WARNING: only queues storage refused; a copy of a stored one would overwrite another tab's messages.
const unsaved = new Map<string, Queued[]>();

const hasTexts = ({ body, nonce, refusal }: JsonRecord) =>
  [body, nonce, refusal ?? ""].every(isText);

const isQueued = (item: Json): item is Queued =>
  isRecord(item) && isNumber(item.createdAt) && Array.isArray(item.mentions) && hasTexts(item);

function parsed(raw: string | null) {
  if (raw === null) return [];
  try {
    const items: Json = JSON.parse(raw);
    return Array.isArray(items) ? items.filter(isQueued) : [];
  } catch {
    return [];
  }
}

const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

globalThis.addEventListener("storage", ({ key }) => {
  if (key?.startsWith(PREFIX) !== true) return;
  unsaved.delete(key);
  changed();
});

export const outboxKey = (userId: string, roomId: string) => `${PREFIX}${userId}.${roomId}`;

export function load(key: string) {
  const known = unsaved.get(key);
  if (known !== undefined) return known;
  try {
    return parsed(localStorage.getItem(key));
  } catch {
    return [];
  }
}

export function save(key: string, queue: Queued[]) {
  unsaved.set(key, queue);
  attempt(() => {
    if (queue.length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(queue));
    unsaved.delete(key);
  });
  changed();
}

const strays = (keys: Iterable<string>, kept: string) =>
  [...keys].filter((key) => key.startsWith(PREFIX) && !key.startsWith(kept));

/** Drops the unsent messages of everyone but `owner`; of everyone when no one is signed in. */
export function forgetOutboxes(owner: string | null) {
  const kept = `${PREFIX}${owner ?? ""}.`;
  for (const key of strays(unsaved.keys(), kept)) unsaved.delete(key);
  attempt(() => {
    for (const key of strays(Object.keys(localStorage), kept)) localStorage.removeItem(key);
  });
  changed();
}
