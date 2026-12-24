// A message written in this browser that the room has not taken yet. It
// keeps its nonce from the start, so sending it twice still makes one
// message: the Worker answers a repeated nonce with what it already holds.
export type Queued = {
  body: string;
  createdAt: number;
  mentions: string[];
  nonce: string;
  // Why the room turned it down; null while it waits its turn.
  refusal: string | null;
};

const PREFIX = "parley.outbox.";

// The queues storage would not take, off or full: each lives as long as the
// page. NOTE: never a copy of what storage holds, which another tab may have
// changed since; saving over it from a copy would lose that tab's message.
const unsaved = new Map<string, Queued[]>();

const SHAPE = { body: "string", createdAt: "number", nonce: "string", refusal: "string" };

// Storage another version of this page wrote may hold anything.
const isQueued = (item: unknown): item is Queued => {
  const fields: Record<string, unknown> = { ...(item as object) };
  // NOTE: a message still waiting has no refusal (null).
  fields.refusal ??= "";
  return (
    Object.entries(SHAPE).every(([name, kind]) => typeof fields[name] === kind) &&
    Array.isArray(fields.mentions)
  );
};

function parsed(raw: string | null): Queued[] {
  if (raw === null) return [];
  try {
    const items: unknown = JSON.parse(raw);
    return Array.isArray(items) ? items.filter(isQueued) : [];
  } catch {
    return [];
  }
}

const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

// Calls back after every change to any queue, here or in another tab.
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// Another tab's change, whether or not its room is open here.
globalThis.addEventListener("storage", ({ key }) => {
  if (key?.startsWith(PREFIX) !== true) return;
  // NOTE: what another tab stored, or forgot, wins over a queue kept here.
  unsaved.delete(key);
  changed();
});

export const outboxKey = (userId: string, roomId: string): string => `${PREFIX}${userId}.${roomId}`;

export function load(key: string): Queued[] {
  const kept = unsaved.get(key);
  if (kept !== undefined) return kept;
  try {
    return parsed(localStorage.getItem(key));
  } catch {
    return [];
  }
}

export function save(key: string, queue: Queued[]): void {
  try {
    if (queue.length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(queue));
    unsaved.delete(key);
  } catch {
    // NOTE: the copy in memory still sends.
    unsaved.set(key, queue);
  }
  changed();
}

// Queues among these keys that are not under the kept prefix.
const strays = (keys: Iterable<string>, kept: string): string[] =>
  [...keys].filter((key) => key.startsWith(PREFIX) && !key.startsWith(kept));

function forgetSaved(kept: string): void {
  try {
    for (const key of strays(Object.keys(localStorage), kept)) localStorage.removeItem(key);
  } catch {
    // NOTE: with storage off, nothing was kept to forget.
  }
}

// Unsent messages belong to the person who wrote them: once someone else,
// or no one, is signed in here, theirs go.
export function forgetOutboxes(owner: string | null): void {
  // NOTE: with no owner this names no queue, as every user id has a character.
  const kept = `${PREFIX}${owner ?? ""}.`;
  for (const key of strays(unsaved.keys(), kept)) unsaved.delete(key);
  forgetSaved(kept);
  changed();
}
