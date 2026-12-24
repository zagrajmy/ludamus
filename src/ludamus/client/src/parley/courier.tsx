import type { Bootstrap, Room } from "./protocol";
import type { RoomCache } from "./room-cache";

import { useOutbox } from "./outbox";
import { useRoomSocket } from "./use-room";

const ignore = () => null;

// Sends what waits for a room that is not open, over a socket of its own.
// Shown for as long as something waits, and never beside the open room,
// which sends for itself. A refusal stays in the queue, for the list to say.
export function Courier({
  bootstrap,
  cache,
  onPassClosed,
  onRefused,
  room,
}: {
  bootstrap: Bootstrap;
  cache: RoomCache;
  onPassClosed: () => void;
  onRefused: () => Promise<boolean>;
  room: Room;
}) {
  const { agent, offline } = useRoomSocket({
    agentHost: bootstrap.agentHost,
    onPassClosed,
    onRefused,
    room,
  });
  useOutbox({
    held: false,
    offline,
    onMuted: ignore,
    onRefused: ignore,
    // Reopened, the room shows it at once. NOTE: it may be there already, if
    // the room took it before and only the answer was lost.
    onSent: (message) => {
      const known = cache.recall(room.id);
      if (known === undefined || known.some(({ id }) => id === message.id)) return;
      cache.remember(room.id, [...known, message]);
    },
    roomId: room.id,
    socket: agent,
    userId: bootstrap.user.id,
  });
  return null;
}
