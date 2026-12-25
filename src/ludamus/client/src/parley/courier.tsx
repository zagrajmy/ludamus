import type { Bootstrap, Room } from "./protocol";
import type { RoomCache } from "./room-cache";

import { useOutbox } from "./outbox";
import { useRoomSocket } from "./use-room";

const ignore = () => null;

/** Sends what waits for a room that is not open; the open room sends for itself. */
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
