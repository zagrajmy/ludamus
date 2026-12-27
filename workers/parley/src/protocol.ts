// One event's rooms on a pass: whether its own chat is open to this person,
// and its programme points they are in, which end with it.
export type EventGrant = {
  chat: boolean;
  endsAt: number;
  // Each programme point by pk, and whether it still takes messages.
  sessions: Record<string, boolean>;
  // Whether the event's chat still takes messages.
  writable: boolean;
};

// One pass for every sphere. It lists the spheres someone manages, whose
// every room they moderate, and otherwise only their own events, each by
// its room's name "<sphere>:<pk>".
export type Capability = {
  aud: "parley";
  avatar: string;
  // Whether direct and group conversations are open to this person at all.
  direct?: boolean;
  events: Record<string, EventGrant>;
  exp: number;
  iat: number;
  iss: "ludamus";
  jti: string;
  managed: Record<string, { organizers: boolean }>;
  name: string;
  readOnlyAfter: number;
  retainFor: number;
  sub: string;
};

export type MemberState = "active" | "request";

export type Member = { state: MemberState; user: string; writable: boolean };

export type ConversationKind = "direct" | "encounter" | "group" | "party" | "staff";

// Who is in a conversation, as Django last saw it. A newer one replaces it whole.
export type Membership = {
  conversation: string;
  iat: number;
  kind: ConversationKind;
  members: Member[];
  // Whether only a pass with direct messages open gets in.
  needsDirect: boolean;
  // How long each message is kept, in seconds.
  retainFor: number;
};

// "Every pass this sphere issued to sub before revokedBefore is void"; sub
// "*" covers everyone in the sphere. It matters until those passes would
// have expired on their own, which is the revocation's own exp.
export type Reported = Pick<
  Message,
  "authorId" | "authorName" | "body" | "createdAt" | "deletedAt"
>;

// Django asking after one message, to keep a copy with a report of it.
export type Lookup = { messageId: number; room: string };

// What Django writes into a case's thread, always as the system, never a person.
export type ThreadPost = {
  authorName: string;
  body: string;
  conversation: string;
  nonce: string;
};

export type Revocation = {
  exp: number;
  revokedBefore: number;
  sphere: string;
  sub: string;
};

// NOTE: application close codes the browser reads as "fetch a new pass",
// never as a reason to retry the same one.
export const PASS_EXPIRED = 4401;
export const PASS_REVOKED = 4403;
// Not on the conversation's member list, or not yet: the socket redials, as
// it would after any drop, rather than fetching a new pass.
export const NOT_A_MEMBER = 4404;

export type SocketPass = Capability | (Pick<Capability, "sub" | "exp" | "iat"> & { ref: string });

// Pending sockets need only enough identity for revocation and membership updates.
export type ConnectionState =
  | { admitted: false; capability: Pick<Capability, "sub" | "iat"> }
  | { admitted: true; capability: SocketPass };

// The quick reactions, shown first and in this order; any other emoji
// follows in the order it was first given.
export const REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🎲"] as const;

// A message takes this many kinds of reaction at most.
export const MAX_REACTION_KINDS = 20;

// Who reacted with what; a reaction nobody holds is left out.
export type Reactions = Record<string, string[]>;

// The name each of those people reacted under.
export type Reactors = Record<string, string>;

export type Message = {
  authorAvatarUrl: string;
  authorId: string;
  authorName: string;
  body: string;
  createdAt: number;
  deletedAt: number | null;
  id: number;
  mentions: string[];
  nonce: string;
  reactions: Reactions;
  reactors: Reactors;
};

export type ReactionChange = { messageId: number; reactions: Reactions; reactors: Reactors };

export type ServerEvent =
  | { type: "message.created"; v: 1; payload: Message }
  | { type: "message.deleted"; v: 1; payload: { id: number } }
  | { type: "reaction.changed"; v: 1; payload: ReactionChange }
  | { type: "presence.changed"; v: 1; payload: { count: number } }
  | { type: "typing.changed"; v: 1; payload: { expiresAt: number; userId: string } }
  | { type: "restriction.changed"; v: 1; payload: { mutedUntil: number | null; userId: string } }
  | { type: "room.archived"; v: 1; payload: Record<string, never> }
  | {
      type: "room.activity";
      v: 1;
      payload: { at: number; latestMessageId: number; mentionedBy: string[]; roomId: string };
    }
  | { type: "unread.changed"; v: 1; payload: { roomId: string; unread: boolean } }
  | { type: "mentions.changed"; v: 1; payload: { mentionedBy: string[]; roomId: string } };

export type RoomActivity = { at: number; mentionedBy: string[]; unread: boolean };

export type RpcError = {
  // pending: a request not yet accepted takes one message, no more.
  // full: a message holds as many kinds of reaction as it may.
  // wrong_account: a message by someone other than whose pass this is.
  code:
    | "archived"
    | "forbidden"
    | "full"
    | "invalid"
    | "muted"
    | "pending"
    | "rate_limited"
    | "wrong_account";
  ok: false;
};

export type RpcResult<T> = { ok: true; value: T } | RpcError;
