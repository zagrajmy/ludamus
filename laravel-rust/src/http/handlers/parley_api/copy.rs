//! The chat client's words, translated here.

use serde_json::{Map, Value};

use crate::http::context::Locale;

/// Django's `gettext_noop`: marks a phrase for the catalog; the copy translates it per request.
pub(super) const fn t(msgid: &'static str) -> &'static str {
    msgid
}

/// Django's `ngettext_noop`.
pub(super) const fn n(singular: &'static str, plural: &'static str) -> (&'static str, &'static str) {
    (singular, plural)
}

/// Django's `_copy`, `_conversation_copy` and `_reaction_copy`: the chat's phrases by key.
pub(super) const PHRASES: &[(&str, &str)] = &[
    ("title", t("Chat")),
    ("closeLabel", t("Close chat")),
    ("loading", t("Gathering conversations…")),
    ("offline", t("Connection lost. Reconnecting…")),
    (
        "emptyEvent",
        t("Quiet in here. Say hello before someone starts a rules debate."),
    ),
    (
        "emptyOrganizers",
        t("Just the organizers in here. Plan away, nobody else can read it."),
    ),
    ("emptyParty", t("Your party's own chat. Say hello to everyone.")),
    (
        "emptyEncounter",
        t("A chat for everyone signed up for this encounter. Say hello to everyone."),
    ),
    (
        "emptySession",
        t("You found the table first. Leave a note for the others."),
    ),
    ("readOnly", t("You can read this conversation, but not write in it.")),
    ("emptyReadOnly", t("Nobody has written here yet.")),
    ("deleteConfirm", t("Delete this message for everyone?")),
    ("muteConfirm", t("Mute this person indefinitely? They can still read.")),
    ("muted", t("Writing access limited.")),
    ("writingRestored", t("Writing access restored.")),
    ("messageLabel", t("Message")),
    ("messageListLabel", t("Messages")),
    ("scrollLatest", t("Jump to the latest messages")),
    ("sendLabel", t("Send message")),
    ("roomsLabel", t("Conversations")),
    ("backLabel", t("Back to conversations")),
    ("loadEarlier", t("Load earlier messages")),
    ("historyFailed", t("Could not load messages.")),
    ("retentionNote", t("Messages disappear a year after they are written.")),
    ("deletedMessage", t("Message deleted")),
    ("retry", t("Try again")),
    ("sending", t("Sending…")),
    ("waitingToSend", t("Waiting for connection")),
    ("notSent", t("Not sent")),
    ("discardMessage", t("Discard")),
    ("writePlaceholder", t("Write a message…")),
    ("connectionError", t("Could not connect to the chat.")),
    ("messageTooLong", t("Messages can be up to 1,000 characters.")),
    ("errorArchived", t("This conversation is archived.")),
    ("errorForbidden", t("You do not have permission to do that.")),
    ("errorInvalid", t("That message could not be sent.")),
    ("errorMuted", t("Your writing access is currently muted.")),
    ("errorRateLimited", t("Too many messages. Wait a moment and try again.")),
    ("errorUnknown", t("Something went wrong. Try again.")),
    ("deleteLabel", t("Delete message")),
    ("messageActions", t("Message actions")),
    ("linkCopied", t("Link copied.")),
    ("sessionRoom", t("Programme point")),
    ("eventRoom", t("Event chat")),
    ("organizersRoom", t("Organizers")),
    ("partyRoom", t("Party")),
    (
        "partyHint",
        t("Everyone in your party is here. To leave this chat, leave the party."),
    ),
    ("encounterRoom", t("Encounter")),
    (
        "encounterHint",
        t("The organizer and everyone signed up are here. To leave this chat, cancel your signup."),
    ),
    ("moderatorDelete", t("Delete as moderator")),
    ("muteOneHour", t("Mute for 1 hour")),
    ("muteOneDay", t("Mute for 24 hours")),
    ("muteSevenDays", t("Mute for 7 days")),
    ("muteIndefinitely", t("Mute indefinitely")),
    ("muteLabel", t("Change writing access")),
    ("restoreWriting", t("Restore writing access")),
    ("unread", t("Unread")),
    ("copyLink", t("Copy message link")),
    ("reportMessage", t("Report message")),
    ("reported", t("Message reported. Zagrajmy staff will write to you.")),
    (
        "reportConfirm",
        t(
            "Report this message to Zagrajmy staff? You confirm you are reporting it in good faith and that the report is accurate.",
        ),
    ),
    ("cancelLabel", t("Cancel")),
    ("mutedUntil", t("Your writing access is muted until %(time)s.")),
    ("typingOne", t("%(name)s is typing…")),
    ("typingTwo", t("%(first)s and %(second)s are typing…")),
    ("typingMany", t("Several people are typing…")),
    ("typingSomeone", t("Someone")),
    ("newMessage", t("New message")),
    ("newGroup", t("New group")),
    ("searchPeople", t("Find a person")),
    ("searchHint", t("Type at least two letters of their name.")),
    ("searching", t("Searching…")),
    ("nobodyFound", t("Nobody by that name you can write to.")),
    ("groupName", t("Name (optional)")),
    ("groupPeople", t("People in the group")),
    ("groupNeedsPeople", t("Add at least one person.")),
    ("groupTitleTooLong", t("Group names can be up to 80 characters.")),
    ("createGroup", t("Create group")),
    ("removeSelected", t("Remove %(name)s")),
    ("directMessage", t("Direct message")),
    ("requests", t("Requests")),
    ("onThisPage", t("On this page")),
    ("allChats", t("All chats")),
    ("moderation", t("Moderation")),
    (
        "linkUnavailable",
        t("That chat can't be opened here. It may have closed, or your access to it has changed."),
    ),
    ("moderatorView", t("Moderator view")),
    ("moderatorReading", t("You are reading this chat as a moderator.")),
    ("writeAsOrganizer", t("Write as organizer")),
    ("organizerPlaceholder", t("Write to everyone in this chat…")),
    (
        "messagingNeedsAge",
        t("To message people directly, confirm you're 16 or older."),
    ),
    ("confirmAge", t("Confirm your age")),
    ("messagingUnder16", t("Direct messages open once you turn 16.")),
    ("requestFrom", t("Wants to message you")),
    ("requestQuestion", t("%(name)s wants to message you.")),
    ("accept", t("Accept")),
    ("decline", t("Decline")),
    ("block", t("Block")),
    ("blockPerson", t("Block %(name)s")),
    (
        "blockConfirm",
        t("Block %(name)s? Neither of you will be able to write to the other."),
    ),
    (
        "emptyDirect",
        t("Say hello. Until they accept, they will see only your first message."),
    ),
    ("emptyGroup", t("A brand new group. Say hello to everyone.")),
    (
        "errorPending",
        t("They have not accepted your message yet. You can write more once they do."),
    ),
    (
        "errorNotFound",
        t("That person or conversation is no longer available."),
    ),
    ("errorTooMany", t("A group can have up to 50 people.")),
    ("detailsLabel", t("Conversation details")),
    ("backToConversation", t("Back to the conversation")),
    ("membersLabel", t("People")),
    ("mentionedYou", t("Mentioned you")),
    ("mentionPeople", t("People in this conversation")),
    ("you", t("(you)")),
    ("addPeople", t("Add people")),
    ("memberAdded", t("%(name)s added.")),
    ("removeMember", t("Remove %(name)s from the group")),
    ("removeConfirm", t("Remove %(name)s from the group?")),
    ("removeLabel", t("Remove")),
    ("leaveGroup", t("Leave group")),
    (
        "leaveGroupConfirm",
        t("Leave this group? Its messages will stop reaching you."),
    ),
    ("leaveConversation", t("Leave conversation")),
    ("backToNewMessage", t("Back to new message")),
    ("nameLabel", t("Conversation name")),
    (
        "nameHint",
        t("Everyone in it sees this name. Leave it empty to go back to the default."),
    ),
    ("nameSaved", t("Name saved.")),
    ("saveName", t("Save name")),
    ("blockedMessage", t("A message from someone you blocked.")),
    ("blockedNotice", t("%(name)s blocked.")),
    ("blockedPeople", t("Blocked people")),
    (
        "blockedHint",
        t("They cannot start a conversation with you, and their messages stay hidden from you."),
    ),
    (
        "blockHideConfirm",
        t(
            "Block %(name)s? Their messages will be hidden from you, and they will not be able to start a conversation with you.",
        ),
    ),
    ("nobodyBlocked", t("You have not blocked anyone.")),
    ("unblock", t("Unblock")),
    ("unblocked", t("%(name)s unblocked.")),
    ("unblockPerson", t("Unblock %(name)s")),
    (
        "leaveConversationConfirm",
        t("Leave this conversation? It will disappear from your list."),
    ),
    ("react", t("React")),
    ("reactionsLabel", t("Reactions")),
    ("reactionThumbsUp", t("Thumbs up")),
    ("reactionHeart", t("Heart")),
    ("reactionLaugh", t("Laughing")),
    ("reactionSurprised", t("Surprised")),
    ("reactionSad", t("Sad")),
    ("reactionDice", t("Dice")),
    ("errorReactionGone", t("That message no longer takes reactions.")),
    (
        "errorReactionRateLimited",
        t("Too many reactions. Wait a moment and try again."),
    ),
    (
        "errorReactionFull",
        t("This message has as many kinds of reaction as it takes."),
    ),
    ("addReaction", t("Add a reaction")),
    ("reactionPicker", t("Choose an emoji")),
    ("searchEmoji", t("Search emoji")),
    ("loadingEmoji", t("Loading emoji…")),
    ("noEmoji", t("No emoji found.")),
    ("reactorYou", t("you")),
    ("reactorBlocked", t("someone you blocked")),
];

/// The phrases that change with a count. Each ships the catalog's forms for the counts Polish
/// tells apart (1, 2, 5); the client fills in `%(count)s` itself.
pub(super) const PLURALS: &[(&str, (&str, &str))] = &[
    (
        "moderatedRooms",
        n("%(count)s chat you moderate", "%(count)s chats you moderate"),
    ),
    ("presence", n("%(count)s person here", "%(count)s people here")),
    (
        "unreadCount",
        n("%(count)s unread conversation", "%(count)s unread conversations"),
    ),
    ("members", n("%(count)s member", "%(count)s members")),
    (
        "reactionCount",
        n("%(reaction)s: %(count)s person", "%(reaction)s: %(count)s people"),
    ),
];

/// The chat's words in the viewer's language.
pub(super) fn copy(locale: Locale) -> Map<String, Value> {
    let mut copy = Map::new();
    for (key, (singular, plural)) in PLURALS {
        for (suffix, count) in [("One", 1), ("Few", 2), ("Many", 5)] {
            copy.insert(
                format!("{key}{suffix}"),
                Value::String(locale.n(singular, plural, count)),
            );
        }
    }
    for (key, msgid) in PHRASES {
        copy.insert((*key).to_owned(), Value::String(locale.t(msgid)));
    }
    copy
}
