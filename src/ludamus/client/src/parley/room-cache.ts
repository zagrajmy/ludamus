import type { Message } from "./protocol";

const ROOMS = 20;

export type RoomCache = {
  forget: (roomId: string) => void;
  recall: (roomId: string) => Message[] | undefined;
  remember: (roomId: string, messages: Message[]) => void;
};

export function roomCache() {
  const rooms = new Map<string, Message[]>();
  const cache: RoomCache = {
    forget: (roomId) => void rooms.delete(roomId),
    recall: (roomId) => rooms.get(roomId),
    remember: (roomId, messages) => {
      rooms.delete(roomId);
      rooms.set(roomId, messages);
      const oldest = rooms.keys().next();
      if (rooms.size > ROOMS && oldest.done !== true) rooms.delete(oldest.value);
    },
  };
  return cache;
}
