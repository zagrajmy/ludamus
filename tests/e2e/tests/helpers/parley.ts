import type { Locator, Page, WebSocketRoute } from "bloodwright-core/test";

import { expect } from "./fixtures";

export type Person = { avatarUrl: string; id: string; name: string };
export type Conversation = {
  canWrite: boolean;
  // Epoch milliseconds; routeBootstrap gives 0 when a test leaves it out.
  createdAt?: number;
  id: string;
  isAdmin: boolean;
  kind: "direct" | "encounter" | "group" | "party";
  members: Person[];
  name: string;
  state: "active" | "request";
  title: string;
};

export type BootstrapRoom = {
  canModerate: boolean;
  canWrite: boolean;
  createdAt?: number;
  id: string;
  kind: string;
  moderating: boolean;
  sphere: number;
  title: string;
};

// What /parley/bootstrap/ returns for the superuser e2e state: a manager of
// sphere 1 with its event's chat and one read-only programme point.
export const bootstrap = {
  ageGate: null as "unconfirmed" | "under_16" | null,
  agentHost: "localhost:8787",
  ageUrl: "/crowd/profile/privacy/",
  blocked: [] as Person[],
  canMessage: false,
  capabilityToken: "mock-token",
  copy: {
    accept: "Accept",
    addPeople: "Add people",
    addReaction: "Add a reaction",
    allChats: "All chats",
    backLabel: "Back to conversations",
    backToConversation: "Back to the conversation",
    backToNewMessage: "Back to new message",
    block: "Block",
    blockConfirm: "Block %(name)s? Neither of you will be able to write to the other.",
    confirmAge: "Confirm your age",
    messagingNeedsAge: "To message people directly, confirm you're 16 or older.",
    messagingUnder16: "Direct messages open once you turn 16.",
    onThisPage: "On this page",
    organizerPlaceholder: "Write to everyone in this chat…",
    organizersRoom: "Organizers",
    partyHint: "Everyone in your party is here. To leave this chat, leave the party.",
    partyRoom: "Party",
    encounterHint:
      "The organizer and everyone signed up are here. To leave this chat, cancel your signup.",
    encounterRoom: "Encounter",
    blockedHint:
      "They cannot start a conversation with you, and their messages stay hidden from you.",
    blockedMessage: "A message from someone you blocked.",
    blockedNotice: "%(name)s blocked.",
    blockedPeople: "Blocked people",
    blockHideConfirm:
      "Block %(name)s? Their messages will be hidden from you, and they will not be able to start a conversation with you.",
    blockPerson: "Block %(name)s",
    cancelLabel: "Cancel",
    closeLabel: "Close chat",
    connectionError: "Could not connect to the chat.",
    copyLink: "Copy message link",
    createGroup: "Create group",
    decline: "Decline",
    deleteConfirm: "Delete this message for everyone?",
    deletedMessage: "Message deleted",
    deleteLabel: "Delete message",
    detailsLabel: "Conversation details",
    directMessage: "Direct message",
    emptyDirect: "Say hello. Until they accept, they will see only your first message.",
    emptyGroup: "A brand new group. Say hello to everyone.",
    emptyReadOnly: "Nobody has written here yet.",
    emptyEvent: "Quiet in here. Say hello before someone starts a rules debate.",
    emptyOrganizers: "Just the organizers in here. Plan away, nobody else can read it.",
    emptyParty: "Your party's own chat. Say hello to everyone.",
    emptyEncounter: "A chat for everyone signed up for this encounter. Say hello to everyone.",
    emptySession: "You found the table first. Leave a note for the others.",
    errorArchived: "This conversation is archived.",
    errorForbidden: "You do not have permission to do that.",
    errorInvalid: "That message could not be sent.",
    errorMuted: "Your writing access is currently muted.",
    errorNotFound: "That person or conversation is no longer available.",
    errorPending: "They have not accepted your message yet. You can write more once they do.",
    errorRateLimited: "Too many messages. Wait a moment and try again.",
    errorReactionFull: "This message has as many kinds of reaction as it takes.",
    errorReactionGone: "That message no longer takes reactions.",
    errorReactionRateLimited: "Too many reactions. Wait a moment and try again.",
    errorTooMany: "A group can have up to 50 people.",
    errorUnknown: "Something went wrong. Try again.",
    eventRoom: "Event chat",
    groupName: "Name (optional)",
    groupNeedsPeople: "Add at least one person.",
    groupPeople: "People in the group",
    groupTitleTooLong: "Group names can be up to 80 characters.",
    historyFailed: "Could not load messages.",
    leaveConversation: "Leave conversation",
    leaveConversationConfirm: "Leave this conversation? It will disappear from your list.",
    leaveGroup: "Leave group",
    leaveGroupConfirm: "Leave this group? Its messages will stop reaching you.",
    linkCopied: "Link copied.",
    linkUnavailable:
      "That chat can't be opened here. It may have closed, or your access to it has changed.",
    loadEarlier: "Load earlier messages",
    loading: "Gathering conversations…",
    loadingEmoji: "Loading emoji…",
    memberAdded: "%(name)s added.",
    membersFew: "%(count)s members",
    membersLabel: "People",
    membersMany: "%(count)s members",
    membersOne: "%(count)s member",
    mentionedYou: "Mentioned you",
    mentionPeople: "People in this conversation",
    messageActions: "Message actions",
    messageLabel: "Message",
    messageListLabel: "Messages",
    messageTooLong: "Messages can be up to 1,000 characters.",
    moderatedRoomsFew: "%(count)s chats you moderate",
    moderatedRoomsMany: "%(count)s chats you moderate",
    moderatedRoomsOne: "%(count)s chat you moderate",
    moderation: "Moderation",
    moderatorDelete: "Delete as moderator",
    moderatorReading: "You are reading this chat as a moderator.",
    moderatorView: "Moderator view",
    muteConfirm: "Mute this person indefinitely? They can still read.",
    muted: "Writing access limited.",
    mutedUntil: "Your writing access is muted until %(time)s.",
    muteIndefinitely: "Mute indefinitely",
    muteLabel: "Change writing access",
    muteOneDay: "Mute for 24 hours",
    muteOneHour: "Mute for 1 hour",
    muteSevenDays: "Mute for 7 days",
    nameHint: "Everyone in it sees this name. Leave it empty to go back to the default.",
    nameLabel: "Conversation name",
    nameSaved: "Name saved.",
    newGroup: "New group",
    newMessage: "New message",
    nobodyBlocked: "You have not blocked anyone.",
    nobodyFound: "Nobody by that name you can write to.",
    noEmoji: "No emoji found.",
    offline: "Connection lost. Reconnecting…",
    presenceFew: "%(count)s people here",
    presenceMany: "%(count)s people here",
    presenceOne: "%(count)s person here",
    react: "React",
    reactionCountFew: "%(reaction)s: %(count)s people",
    reactionCountMany: "%(reaction)s: %(count)s people",
    reactionCountOne: "%(reaction)s: %(count)s person",
    reactionDice: "Dice",
    reactionHeart: "Heart",
    reactionLaugh: "Laughing",
    reactionPicker: "Choose an emoji",
    reactionSad: "Sad",
    reactionsLabel: "Reactions",
    reactionSurprised: "Surprised",
    reactionThumbsUp: "Thumbs up",
    reactorBlocked: "someone you blocked",
    reactorYou: "you",
    readOnly: "You can read this conversation, but not write in it.",
    removeConfirm: "Remove %(name)s from the group?",
    removeLabel: "Remove",
    removeMember: "Remove %(name)s from the group",
    removeSelected: "Remove %(name)s",
    reportConfirm:
      "Report this message to Zagrajmy staff? You confirm you are reporting it in good faith and that the report is accurate.",
    reported: "Message reported. Zagrajmy staff will write to you.",
    reportMessage: "Report message",
    requestFrom: "Wants to message you",
    requestQuestion: "%(name)s wants to message you.",
    requests: "Requests",
    restoreWriting: "Restore writing access",
    retentionNote: "Messages disappear a year after they are written.",
    retry: "Try again",
    roomsLabel: "Conversations",
    saveName: "Save name",
    scrollLatest: "Jump to the latest messages",
    searchEmoji: "Search emoji",
    searchHint: "Type at least two letters of their name.",
    searching: "Searching…",
    searchPeople: "Find a person",
    sending: "Sending…",
    waitingToSend: "Waiting for connection",
    notSent: "Not sent",
    discardMessage: "Discard",
    sendLabel: "Send message",
    sessionRoom: "Programme point",
    title: "Chat",
    typingMany: "Several people are typing…",
    typingOne: "%(name)s is typing…",
    typingSomeone: "Someone",
    typingTwo: "%(first)s and %(second)s are typing…",
    unblock: "Unblock",
    unblocked: "%(name)s unblocked.",
    unblockPerson: "Unblock %(name)s",
    unread: "Unread",
    unreadCountFew: "%(count)s unread conversations",
    unreadCountMany: "%(count)s unread conversations",
    unreadCountOne: "%(count)s unread conversation",
    writeAsOrganizer: "Write as organizer",
    writePlaceholder: "Write a message…",
    writingRestored: "Writing access restored.",
    you: "(you)",
  },
  conversations: [] as Conversation[],
  csrfToken: "mock-csrf",
  moderationUrl: null as string | null,
  rooms: [
    {
      canModerate: true,
      canWrite: true,
      id: "event:1:5",
      kind: "event",
      moderating: false,
      sphere: 1,
      title: "Zagrajmy",
    },
    {
      canModerate: true,
      canWrite: false,
      id: "session:1:42",
      kind: "session",
      moderating: false,
      sphere: 1,
      title: "Mothership",
    },
  ] as BootstrapRoom[],
  user: { avatarUrl: "", id: "1", name: "E2E Manager" },
};

export type Bootstrap = typeof bootstrap;
type Room = Bootstrap["rooms"][number];

export const eventRoom: Room = bootstrap.rooms[0];
export const sessionRoom: Room = bootstrap.rooms[1];

// A pass the client can read its expiry from; the signature is never checked
// in the browser, so any third segment does.
export function passExpiring(exp: number): string {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url").replaceAll("=", "");
  return `${encode({ alg: "RS256", typ: "JWT" })}.${encode({ exp, sub: "1" })}.signature`;
}

export type BootstrapReply = (Partial<Bootstrap> & { delayMs?: number }) | number;

// Serves /parley/bootstrap/ and the Worker's /auth/exchange. Each reply in
// the list answers one request, the last one repeating; a number is an
// error status, and delayMs holds a reply back. Returns how many bootstraps
// were asked for.
export async function routeBootstrap(
  page: Page,
  replies: BootstrapReply[] = [{}],
  exchangeStatus = 204,
): Promise<{ count: () => number }> {
  let served = 0;
  await page.route("**/parley/bootstrap/", async (route) => {
    const reply = replies[Math.min(served, replies.length - 1)];
    served += 1;
    if (typeof reply === "number") return route.fulfill({ status: reply });
    const { delayMs = 0, ...fields } = reply;
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    const json = { ...bootstrap, ...fields };
    // Django always sends createdAt; most tests have no use for it.
    json.rooms = json.rooms.map((room) => ({ createdAt: 0, ...room }));
    json.conversations = json.conversations.map((each) => ({ createdAt: 0, ...each }));
    return route.fulfill({ contentType: "application/json", json });
  });
  await page.route(/\/auth\/exchange$/u, (route) =>
    route.fulfill({
      headers: {
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Origin": new URL(page.url() || "http://localhost:8000").origin,
      },
      status: exchangeStatus,
    }),
  );
  return { count: () => served };
}

export type Reply =
  | { code: string; ok: false }
  | { ok: true; value: unknown }
  | "reject"
  | "silent";
type Handler = (input: Record<string, unknown>, url: string) => Reply;
type Activity = { at: number; mentionedBy: string[]; unread: boolean };

// Stands in for the chat Worker's Durable Object sockets. Every call
// succeeds unless a handler says otherwise: getActivity returns the given
// activity, loadBefore an empty room. "silent" never answers; "reject"
// fails the call itself, as a broken socket would.
export class FakeWorker {
  readonly calls: { input: Record<string, unknown>; method: string; url: string }[] = [];
  readonly sockets: WebSocketRoute[] = [];
  private readonly handlers = new Map<string, Handler>();
  private unreachable: RegExp | null = null;

  constructor(private readonly activity: Record<string, Activity> = {}) {}

  static async install(page: Page, activity: Record<string, Activity> = {}): Promise<FakeWorker> {
    const worker = new FakeWorker(activity);
    await page.routeWebSocket(/^wss?:\/\/[^/]+\/agents\//u, (socket) => worker.accept(socket));
    return worker;
  }

  on(method: string, handler: Handler): this {
    this.handlers.set(method, handler);
    return this;
  }

  // Server events go to every open socket whose URL matches.
  push(type: string, payload: unknown, path: RegExp = /./u): void {
    for (const socket of this.sockets) {
      if (path.test(socket.url())) socket.send(JSON.stringify({ payload, type, v: 1 }));
    }
  }

  async close(code: number, path: RegExp = /./u): Promise<void> {
    const closing = this.sockets.filter((socket) => path.test(socket.url()));
    this.sockets.splice(
      0,
      this.sockets.length,
      ...this.sockets.filter((s) => !closing.includes(s)),
    );
    await Promise.all(closing.map((socket) => socket.close({ code, reason: "test" })));
  }

  // Drops the matching sockets, as a lost network would, and turns away
  // every redial until reachable().
  async unreachableAt(path: RegExp): Promise<void> {
    this.unreachable = path;
    await this.close(1011, path);
  }

  reachable(): void {
    this.unreachable = null;
  }

  called(method: string): { input: Record<string, unknown>; method: string; url: string }[] {
    return this.calls.filter((call) => call.method === method);
  }

  private accept(socket: WebSocketRoute): void {
    if (this.unreachable?.test(socket.url()) === true) {
      void socket.close({ code: 1011, reason: "test" });
      return;
    }
    this.sockets.push(socket);
    // A socket the page closes is gone; only open ones hear pushes and closes.
    socket.onClose(() => {
      const at = this.sockets.indexOf(socket);
      if (at !== -1) this.sockets.splice(at, 1);
    });
    socket.onMessage((raw) => {
      const message = JSON.parse(String(raw)) as {
        args?: Record<string, unknown>[];
        id: string;
        method: string;
        type: string;
      };
      if (message.type !== "rpc") return;
      const input = message.args?.[0] ?? {};
      this.calls.push({ input, method: message.method, url: socket.url() });
      const reply = this.reply(message.method, input, socket.url());
      if (reply === "silent") return;
      socket.send(
        JSON.stringify(
          reply === "reject"
            ? { error: "boom", id: message.id, success: false, type: "rpc" }
            : { done: true, id: message.id, result: reply, success: true, type: "rpc" },
        ),
      );
    });
  }

  private reply(method: string, input: Record<string, unknown>, url: string): Reply {
    const handler = this.handlers.get(method);
    if (handler !== undefined) return handler(input, url);
    if (method === "getActivity") return { ok: true, value: this.activity };
    if (method === "loadBefore") return { ok: true, value: [] };
    return { ok: true, value: {} };
  }
}

export type Message = {
  authorAvatarUrl: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: number;
  deletedAt: number | null;
  id: number;
  mentions?: string[];
  nonce: string;
  reactions?: Record<string, string[]>;
  reactors?: Record<string, string>;
};

export function message(fields: Partial<Message> & Pick<Message, "id">): Message {
  return {
    authorAvatarUrl: "",
    authorId: "2",
    authorName: "Kuba Nowak",
    body: `Message ${fields.id}`,
    createdAt: Date.now(),
    deletedAt: null,
    nonce: `n${fields.id}`,
    ...fields,
  };
}

// Stands in for a page whose template names its room in the HTML, where the
// chat reads it as it mounts.
export async function onPageOf(page: Page, roomId: string): Promise<void> {
  await page.route(
    (url) => url.pathname === "/",
    async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        'data-page-room=""',
        `data-page-room="${roomId}"`,
      );
      await route.fulfill({ body, response });
    },
  );
}

export const launcherOf = (page: Page): Locator => page.getByRole("button", { name: "Open chat" });
export const panelOf = (page: Page): Locator => page.getByRole("dialog", { name: "Chat" });

// Opens the chat and the named room; resolves once the room's history is in.
export async function openRoom(page: Page, title: string, ready?: string): Promise<Locator> {
  await launcherOf(page).click();
  const panel = panelOf(page);
  await panel
    .getByRole("navigation", { name: "Conversations" })
    .getByRole("button", { name: new RegExp(title, "u") })
    .click();
  await expect(panel.getByRole("heading", { name: title })).toBeVisible();
  if (ready !== undefined) await expect(panel.getByText(ready).first()).toBeVisible();
  return panel;
}

export type ApiReply = "abort" | { delayMs?: number; json?: unknown; status: number };
type ApiHandler = (body: Record<string, unknown>, url: URL) => ApiReply;

// Stands in for Django's conversation endpoints. Each path answers from its
// handler, or from the next of a list of replies, the last one repeating.
export async function routeApi(
  page: Page,
  api: Record<string, ApiHandler | ApiReply[]>,
): Promise<{ body: Record<string, unknown>; path: string }[]> {
  const calls: { body: Record<string, unknown>; path: string }[] = [];
  const served = new Map<string, number>();
  await page.route(/\/parley\/(?:people|conversations|blocks)\//u, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const where = url.pathname.replace(/^\/parley\//u, "");
    const data = request.postData();
    const body = data === null ? {} : (JSON.parse(data) as Record<string, unknown>);
    calls.push({ body, path: where });
    const answer = api[where];
    let reply: ApiReply = { json: { error: "not_found" }, status: 404 };
    if (typeof answer === "function") reply = answer(body, url);
    else if (answer !== undefined) {
      const count = served.get(where) ?? 0;
      served.set(where, count + 1);
      reply = answer[Math.min(count, answer.length - 1)]!;
    }
    if (reply === "abort") return route.abort();
    if (reply.delayMs !== undefined)
      await new Promise((resolve) => setTimeout(resolve, reply.delayMs));
    if (reply.status === 204) return route.fulfill({ status: 204 });
    return route.fulfill({ json: reply.json ?? {}, status: reply.status });
  });
  return calls;
}
