import type { Bootstrap, ConversationInfo, Person, Room } from "./protocol";

import { counted } from "./format";

const pk = (conversationId: string) => conversationId.slice("conversation:".length);

type Body = Record<string, string[] | string>;

const failed = (code: string) => ({ code, ok: false }) as const;
const succeeded = <T>(value: T) => ({ ok: true, value }) as const;

async function send<T>(
  bootstrap: Bootstrap,
  { body, path, read }: { body?: Body; path: string; read: (response: Response) => Promise<T> },
) {
  try {
    const response = await fetch(`/parley/${path}`, {
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRFToken": bootstrap.csrfToken },
      method: body === undefined ? "GET" : "POST",
    });
    if (response.ok) return succeeded(await read(response));
    const problem: { error?: string } = await response.json();
    return failed(problem.error ?? "unknown");
  } catch {
    return failed("timeout");
  }
}

const readJson = async <T>(response: Response) => {
  const value: T = await response.json();
  return value;
};

const readNothing = () => Promise.resolve();

export function conversationsApi(bootstrap: Bootstrap) {
  const ask = <T>(path: string) => send<T>(bootstrap, { path, read: readJson });
  const post = <T>(path: string, body: Body = {}) =>
    send<T>(bootstrap, { body, path, read: readJson });
  const tell = (path: string, body: Body = {}) =>
    send(bootstrap, { body, path, read: readNothing });
  return {
    accept: (id: string) => post<ConversationInfo>(`conversations/${pk(id)}/accept/`),
    addMembers: (id: string, memberIds: string[]) =>
      post<ConversationInfo>(`conversations/${pk(id)}/members/`, { memberIds }),
    block: (userId: string) => tell("blocks/", { userId }),
    createGroup: (title: string, memberIds: string[]) =>
      post<ConversationInfo>("conversations/groups/", { memberIds, title }),
    decline: (id: string) => tell(`conversations/${pk(id)}/decline/`),
    leave: (id: string) => tell(`conversations/${pk(id)}/leave/`),
    list: async () => {
      const answer = await ask<{ conversations: ConversationInfo[] }>("conversations/");
      return answer.ok ? succeeded(answer.value.conversations) : answer;
    },
    removeMember: (id: string, memberId: string) =>
      tell(`conversations/${pk(id)}/members/${memberId}/remove/`),
    rename: (id: string, name: string) =>
      post<ConversationInfo>(`conversations/${pk(id)}/name/`, { name }),
    search: async (query: string) => {
      const answer = await ask<{ people: Person[] }>(
        `people/?${new URLSearchParams({ q: query }).toString()}`,
      );
      return answer.ok ? succeeded(answer.value.people) : answer;
    },
    startDirect: (userId: string) => post<ConversationInfo>("conversations/direct/", { userId }),
    unblock: (userId: string) => tell(`blocks/${userId}/remove/`),
  };
}

export type ConversationsApi = ReturnType<typeof conversationsApi>;

export function counterpart(conversation: ConversationInfo, userId: string) {
  return conversation.members.find(({ id }) => id !== userId);
}

export function asRoom(conversation: ConversationInfo, fallbackTitle: string) {
  const room: Room = {
    canModerate: false,
    canWrite: conversation.canWrite && conversation.state === "active",
    conversation,
    createdAt: conversation.createdAt,
    id: conversation.id,
    kind: "conversation",
    moderating: false,
    title: conversation.title === "" ? fallbackTitle : conversation.title,
  };
  return room;
}

export function roomKind(copy: Bootstrap["copy"], room: Room) {
  const { conversation } = room;
  if (conversation === undefined) {
    const kinds: Record<Room["kind"], string> = {
      conversation: room.title,
      event: copy.eventRoom,
      organizers: copy.organizersRoom,
      session: copy.sessionRoom,
    };
    return kinds[room.kind];
  }
  if (conversation.kind === "direct") return copy.directMessage;
  const members = counted(copy, "members", conversation.members.length);
  const owners: Partial<Record<ConversationInfo["kind"], string>> = {
    encounter: copy.encounterRoom,
    party: copy.partyRoom,
  };
  const owner = owners[conversation.kind];
  return owner === undefined ? members : `${owner} · ${members}`;
}

export function refusal(code: string, copy: Bootstrap["copy"]) {
  const messages = new Map(
    Object.entries({
      forbidden: copy.errorForbidden,
      invalid_title: copy.groupTitleTooLong,
      no_people: copy.groupNeedsPeople,
      not_found: copy.errorNotFound,
      timeout: copy.connectionError,
      too_many: copy.errorTooMany,
    }),
  );
  return messages.get(code) ?? copy.errorUnknown;
}
