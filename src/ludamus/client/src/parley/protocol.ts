export type Copy = Record<
  | "accept"
  | "addPeople"
  | "addReaction"
  | "allChats"
  | "backLabel"
  | "backToConversation"
  | "backToNewMessage"
  | "block"
  | "blockConfirm"
  | "blockedHint"
  | "blockedMessage"
  | "blockedNotice"
  | "blockedPeople"
  | "blockHideConfirm"
  | "blockPerson"
  | "cancelLabel"
  | "closeLabel"
  | "confirmAge"
  | "connectionError"
  | "copyLink"
  | "createGroup"
  | "decline"
  | "deleteConfirm"
  | "deletedMessage"
  | "deleteLabel"
  | "detailsLabel"
  | "directMessage"
  | "discardMessage"
  | "emptyDirect"
  | "emptyEncounter"
  | "emptyEvent"
  | "emptyGroup"
  | "emptyOrganizers"
  | "emptyParty"
  | "emptyReadOnly"
  | "emptySession"
  | "encounterHint"
  | "encounterRoom"
  | "errorArchived"
  | "errorForbidden"
  | "errorInvalid"
  | "errorMuted"
  | "errorNotFound"
  | "errorPending"
  | "errorRateLimited"
  | "errorReactionFull"
  | "errorReactionGone"
  | "errorReactionRateLimited"
  | "errorTooMany"
  | "errorUnknown"
  | "eventRoom"
  | "groupName"
  | "groupNeedsPeople"
  | "groupPeople"
  | "groupTitleTooLong"
  | "historyFailed"
  | "leaveConversation"
  | "leaveConversationConfirm"
  | "leaveGroup"
  | "leaveGroupConfirm"
  | "linkCopied"
  | "linkUnavailable"
  | "loadEarlier"
  | "loading"
  | "loadingEmoji"
  | "memberAdded"
  | "membersFew"
  | "membersLabel"
  | "membersMany"
  | "membersOne"
  | "mentionedYou"
  | "mentionPeople"
  | "messageActions"
  | "messageLabel"
  | "messageListLabel"
  | "messageTooLong"
  | "messagingNeedsAge"
  | "messagingUnder16"
  | "moderatedRoomsFew"
  | "moderatedRoomsMany"
  | "moderatedRoomsOne"
  | "moderation"
  | "moderatorDelete"
  | "moderatorReading"
  | "moderatorView"
  | "muteConfirm"
  | "muted"
  | "mutedUntil"
  | "muteIndefinitely"
  | "muteLabel"
  | "muteOneDay"
  | "muteOneHour"
  | "muteSevenDays"
  | "nameHint"
  | "nameLabel"
  | "nameSaved"
  | "newGroup"
  | "newMessage"
  | "nobodyBlocked"
  | "nobodyFound"
  | "noEmoji"
  | "notSent"
  | "offline"
  | "onThisPage"
  | "organizerPlaceholder"
  | "organizersRoom"
  | "partyHint"
  | "partyRoom"
  | "presenceFew"
  | "presenceMany"
  | "presenceOne"
  | "react"
  | "reactionCountFew"
  | "reactionCountMany"
  | "reactionCountOne"
  | "reactionDice"
  | "reactionHeart"
  | "reactionLaugh"
  | "reactionPicker"
  | "reactionSad"
  | "reactionsLabel"
  | "reactionSurprised"
  | "reactionThumbsUp"
  | "reactorBlocked"
  | "reactorYou"
  | "readOnly"
  | "removeConfirm"
  | "removeLabel"
  | "removeMember"
  | "removeSelected"
  | "reportConfirm"
  | "reported"
  | "reportMessage"
  | "requestFrom"
  | "requestQuestion"
  | "requests"
  | "restoreWriting"
  | "retentionNote"
  | "retry"
  | "roomsLabel"
  | "saveName"
  | "scrollLatest"
  | "searchEmoji"
  | "searchHint"
  | "searching"
  | "searchPeople"
  | "sending"
  | "sendLabel"
  | "sessionRoom"
  | "title"
  | "typingMany"
  | "typingOne"
  | "typingSomeone"
  | "typingTwo"
  | "unblock"
  | "unblocked"
  | "unblockPerson"
  | "unread"
  | "unreadCountFew"
  | "unreadCountMany"
  | "unreadCountOne"
  | "waitingToSend"
  | "writeAsOrganizer"
  | "writePlaceholder"
  | "writingRestored"
  | "you",
  string
>;

export type Person = { avatarUrl: string; id: string; name: string };

export type ConversationInfo = {
  kind: "direct" | "encounter" | "group" | "party" | "staff";
  canWrite: boolean;
  createdAt: number;
  id: string;
  isAdmin: boolean;
  members: Person[];
  name: string;
  state: "active" | "request";
  title: string;
};

export type Room = {
  kind: "conversation" | "event" | "organizers" | "session";
  canModerate: boolean;
  canWrite: boolean;
  conversation?: ConversationInfo;
  createdAt: number;
  id: string;
  moderating: boolean;
  sphere?: number;
  title: string;
};
export type Bootstrap = {
  ageGate: "unconfirmed" | "under_16" | null;
  agentHost: string;
  ageUrl: string;
  blocked: Person[];
  canMessage: boolean;
  capabilityToken: string;
  conversations: ConversationInfo[];
  copy: Copy;
  csrfToken: string;
  moderationUrl: string | null;
  rooms: Room[];
  user: { avatarUrl: string; id: string; name: string };
};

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
  reactions?: Reactions;
  reactors?: Reactors;
};

export type Reactions = Record<string, string[]>;
export type Reactors = Record<string, string>;

export type ReactionChange = { messageId: number; reactions: Reactions; reactors: Reactors };

export type RoomActivity = { at: number; mentionedBy: string[]; unread: boolean };

export type Result<T> = { ok: false; code: string } | { ok: true; value: T };

const CALL_TIMEOUT = 10_000;
const UNANSWERED = { code: "timeout", ok: false } as const;

export function answerOf<T>(call: Promise<Result<T>>) {
  return Promise.race([
    call.catch(() => UNANSWERED),
    new Promise<Result<T>>((resolve) => setTimeout(() => resolve(UNANSWERED), CALL_TIMEOUT)),
  ]);
}
export type RoomEvent =
  | { type: "mentions.changed"; payload: { mentionedBy: string[]; roomId: string }; v: 1 }
  | { type: "message.created"; payload: Message; v: 1 }
  | { type: "message.deleted"; payload: { id: number }; v: 1 }
  | { type: "presence.changed"; payload: { count: number }; v: 1 }
  | { type: "reaction.changed"; payload: ReactionChange; v: 1 }
  | {
      type: "restriction.changed";
      payload: { mutedUntil: number | null; userId: string };
      v: 1;
    }
  | { type: "room.activity"; payload: { at: number; mentionedBy: string[]; roomId: string }; v: 1 }
  | { type: "typing.changed"; payload: { expiresAt: number; userId: string }; v: 1 }
  | { type: "unread.changed"; payload: { roomId: string; unread: boolean }; v: 1 };

export function agentUrl(host: string) {
  if (host.includes("://")) return new URL(host);
  const { hostname } = new URL(`http://${host}`);
  const local =
    hostname === "localhost" || hostname.endsWith(".localhost") || hostname === "127.0.0.1";
  return new URL(`${local ? "http" : "https"}://${host}`);
}
