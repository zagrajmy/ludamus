import type { FeedEncounterRow, FeedEventRow } from "@zagrajmy/core/feed";
import { FeedStore } from "@zagrajmy/core/ports/feed-store";
import { dateLeaf } from "@zagrajmy/i18n";
import type { DateLeaf } from "@zagrajmy/i18n";
import { Effect, Option } from "effect";

import { LinkButton } from "../client/effect-ui/kit/button.js";
import {
  EncounterCard,
  EventCard,
  FeedGrid,
} from "../client/effect-ui/kit/feed-card.js";
import { Icon } from "../client/effect-ui/kit/icon.js";
import {
  EncounterAttendance,
  FeedItem,
  encounterSharePath,
} from "../client/events-feed/cards.js";
import type { FeedEncounterCard } from "../client/events-feed/cards.js";
import {
  parseStoredInstant,
  isBefore,
  storedTimestamp,
} from "../server/format/instant.js";
import type { Instant } from "../server/format/instant.js";
import { markdownToPlainText } from "../server/markdown.js";
import { mediaUrl, placeholderCoverUrl } from "../server/request-context.js";
import type { RequestContext } from "../server/request-context.js";
import { calendarDaysOutline, plusOutline } from "../ui/icons.js";
import { CopyLink } from "./feed.island.js";
import { pass, route, show } from "./page.js";
import type { H, Kit } from "./page.js";

export const pastFeedLimit = 24;

const epochZero: Instant = { epochMillis: 0, microsecond: 0 };

const instantOf = (stored: string) =>
  Option.getOrElse(parseStoredInstant(stored), () => epochZero);

const optionalInstant = (stored: string | null) =>
  stored === null
    ? undefined
    : Option.getOrUndefined(parseStoredInstant(stored));

const leafFor = (options: {
  readonly context: RequestContext;
  readonly end: string | null;
  readonly start: string;
}): DateLeaf =>
  Option.getOrElse(
    dateLeaf({
      end: options.end ?? undefined,
      locale: options.context.translator.locale,
      now: storedTimestamp(options.context.now),
      start: options.start,
    }),
    () => ({
      band: "",
      bandIsLong: false,
      datetime: options.start,
      day: "",
      hour: "",
      isOngoing: false,
      isRange: false,
      isSunday: false,
      isToday: false,
      label: options.start,
      weekday: "",
    })
  );

export const isListedEvent = (event: FeedEventRow, now: Instant) => {
  const published = optionalInstant(event.publicationTime);

  return (
    published !== undefined &&
    !isBefore(now, published) &&
    event.visibility === "public"
  );
};

const isProposalActive = (event: FeedEventRow, now: Instant) => {
  const opens = optionalInstant(event.proposalStartTime);
  const closes = optionalInstant(event.proposalEndTime);

  return (
    opens !== undefined &&
    closes !== undefined &&
    isBefore(opens, now) &&
    isBefore(now, closes)
  );
};

type Dated = Readonly<{ item: FeedItem; start: Instant }>;

const eventItems = (options: {
  readonly context: RequestContext;
  readonly events: readonly FeedEventRow[];
}): readonly Dated[] =>
  options.events.map((event, position) => {
    const start = instantOf(event.startTime);
    const published = optionalInstant(event.publicationTime);

    return {
      item: FeedItem.Event({
        card: {
          coverUrl:
            event.coverImage === ""
              ? placeholderCoverUrl(position)
              : mediaUrl(event.coverImage),
          descriptionText: markdownToPlainText(event.description),
          isLinkOnly: event.visibility === "unlisted",
          isProposalActive: isProposalActive(event, options.context.now),
          isUnpublished:
            published === undefined || isBefore(options.context.now, published),
          leaf: leafFor({
            context: options.context,
            end: event.endTime,
            start: event.startTime,
          }),
          name: event.name,
          sessionCount: event.sessionCount,
          slug: event.slug,
        },
      }),
      start,
    };
  });

const attendanceOf = (
  encounter: FeedEncounterRow,
  options: { readonly isMine: boolean; readonly now: Instant }
) => {
  const hasStarted = !isBefore(options.now, instantOf(encounter.startTime));

  if (encounter.maxParticipants === 0 || hasStarted) {
    return EncounterAttendance.Attending({ count: encounter.rsvpCount });
  }

  if (options.isMine) {
    return EncounterAttendance.SignedUp({
      count: encounter.rsvpCount,
      max: encounter.maxParticipants,
    });
  }

  const left = Math.max(encounter.maxParticipants - encounter.rsvpCount, 0);

  return left === 0
    ? EncounterAttendance.Full()
    : EncounterAttendance.SpotsLeft({ left });
};

const present = (value: string) =>
  value === "" ? Option.none<string>() : Option.some(value);

export const encounterCardOf = (options: {
  readonly context: RequestContext;
  readonly encounter: FeedEncounterRow;
  readonly viewerId: number | null;
}): FeedEncounterCard => {
  const { context, encounter } = options;
  const isMine = encounter.creatorId === options.viewerId;

  return {
    attendance: attendanceOf(encounter, { isMine, now: context.now }),
    coverUrl:
      encounter.headerImage === ""
        ? placeholderCoverUrl(encounter.id)
        : mediaUrl(encounter.headerImage),
    game: present(encounter.game),
    isMine,
    isPublic: encounter.isPublic === 1,
    leaf: leafFor({
      context,
      end: encounter.endTime,
      start: encounter.startTime,
    }),
    organizerName: isMine ? Option.none() : present(encounter.creatorName),
    place: present(encounter.place),
    shareCode: encounter.shareCode,
    title: encounter.title,
  };
};

const encounterItems = (options: {
  readonly context: RequestContext;
  readonly encounters: readonly FeedEncounterRow[];
  readonly viewerId: number | null;
}): readonly Dated[] =>
  options.encounters.map((encounter) => ({
    item: FeedItem.Encounter({
      card: encounterCardOf({
        context: options.context,
        encounter,
        viewerId: options.viewerId,
      }),
    }),
    start: instantOf(encounter.startTime),
  }));

export const mergeFeed = (options: {
  readonly items: readonly Dated[];
  readonly newestFirst: boolean;
}) =>
  options.items
    .toSorted((left, right) =>
      options.newestFirst
        ? right.start.epochMillis - left.start.epochMillis
        : left.start.epochMillis - right.start.epochMillis
    )
    .map((dated) => dated.item);

const loadFeed = Effect.fn("Feed.load")(function* loadFeed(
  context: RequestContext
) {
  const store = yield* FeedStore;
  const { now } = context;

  const viewerId = Option.match(context.viewer, {
    onNone: () => null,
    onSome: (viewer) => viewer.id,
  });

  const events = (yield* store.listEvents(context.sphere.id)).filter(
    (event) => context.hasPanelAccess || isListedEvent(event, now)
  );

  const isEnded = (event: FeedEventRow) =>
    isBefore(instantOf(event.endTime), now);

  const upcomingEvents = events.filter((event) => !isEnded(event));
  const pastEvents = events.filter(isEnded).toReversed();
  const encountersOn = context.sphere.encountersPolicy !== "none";

  const window = {
    now: storedTimestamp(now),
    sphereId: context.sphere.id,
    viewerId,
  };

  const upcomingEncounters = encountersOn
    ? yield* store.listUpcomingEncounters(window)
    : [];

  const pastEncounters = encountersOn
    ? yield* store.listPastEncounters(window)
    : [];

  const announcements = yield* store.listAnnouncements(context.sphere.id);

  const canCreateEncounter =
    viewerId !== null &&
    (context.sphere.encountersPolicy === "everyone" ||
      (context.sphere.encountersPolicy === "managers" &&
        Option.exists(
          context.viewer,
          (viewer) => viewer.sphereRole === "manager"
        )));

  return {
    announcements,
    canCreateEncounter,
    past: mergeFeed({
      items: [
        ...eventItems({ context, events: pastEvents }),
        ...encounterItems({ context, encounters: pastEncounters, viewerId }),
      ],
      newestFirst: true,
    }).slice(0, pastFeedLimit),
    showHidden: context.hasPanelAccess,
    upcoming: mergeFeed({
      items: [
        ...eventItems({ context, events: upcomingEvents }),
        ...encounterItems({
          context,
          encounters: upcomingEncounters,
          viewerId,
        }),
      ],
      newestFirst: false,
    }),
  };
});

type Feed = Effect.Success<ReturnType<typeof loadFeed>>;

const CreateEncounter = (h: H, { t }: Kit) =>
  LinkButton(h, {
    href: "/encounters/create/",
    icon: plusOutline,
    text: t.t("Create Encounter"),
  });

const cards = (h: H, items: readonly FeedItem[], feed: Feed, kit: Kit) =>
  items.map((item) =>
    FeedItem.match(item, {
      Encounter: ({ card }) =>
        EncounterCard(h, {
          card,
          copyButton: kit.mount({
            component: CopyLink,
            name: "CopyLink",
            from: "feed",
            key: card.shareCode,
            props: {
              locale: kit.t.locale,
              path: encounterSharePath(card.shareCode),
            },
          }),
          translator: kit.t,
        }),
      Event: ({ card }) =>
        EventCard(h, { card, showHidden: feed.showHidden, translator: kit.t }),
    })
  );

const Empty = (h: H, feed: Feed, kit: Kit) =>
  h.div
    .class("text-center py-16")
    .children(
      h.div
        .class("text-foreground-muted")
        .children(
          h.div
            .class("mb-4")
            .children(
              Icon(h, calendarDaysOutline, "w-16 h-16 mx-auto opacity-50")
            ),
          h.p
            .class("text-xl font-medium mb-2")
            .children(kit.t.t("Nothing scheduled yet")),
          h.p
            .class("text-sm")
            .children(
              kit.t.t(
                "There are no upcoming events or public encounters. Please check back later!"
              )
            )
        ),
      feed.canCreateEncounter &&
        h.div.class("mt-6").children(CreateEncounter(h, kit))
    );

const Programme = (h: H, feed: Feed, kit: Kit) => {
  const { t } = kit.t;

  if (feed.upcoming.length === 0 && feed.past.length === 0) {
    return [Empty(h, feed, kit)];
  }

  return [
    h.div
      .class("flex items-center justify-between mb-6")
      .children(
        h.h2
          .class("text-2xl font-bold text-foreground")
          .children(t("Upcoming")),
        feed.canCreateEncounter && CreateEncounter(h, kit)
      ),
    feed.upcoming.length === 0
      ? h.p
          .class("text-sm text-foreground-muted py-4 mb-8")
          .children(t("Nothing coming up."))
      : FeedGrid(h, cards(h, feed.upcoming, feed, kit), "mb-12"),
    feed.past.length > 0 &&
      h.h2.class("text-2xl font-bold mb-6 text-foreground").children(t("Past")),
    feed.past.length > 0 && FeedGrid(h, cards(h, feed.past, feed, kit)),
  ];
};

const Announcements = (h: H, feed: Feed, { t }: Kit) =>
  feed.announcements.length > 0 &&
  h.section
    .id("announcements")
    .class("mb-12")
    .attr("aria-labelledby", "announcements-heading")
    .children(
      h.h2
        .id("announcements-heading")
        .class("text-2xl font-bold mb-6 text-foreground")
        .children(t.t("Organization announcements")),
      h.div
        .class("space-y-4")
        .children(
          feed.announcements.map((announcement) =>
            h.article
              .class("card p-6")
              .children(
                h.h3
                  .class("text-lg font-semibold text-foreground mb-2")
                  .children(announcement.title),
                h.p
                  .class("text-foreground-secondary whitespace-pre-line")
                  .children(announcement.content)
              )
          )
        )
    );

export const feedRoutes = [
  route({
    method: "GET",
    path: "/",
    respond: (context) =>
      context.isRootSphere
        ? Effect.succeed(pass)
        : Effect.map(loadFeed(context), (feed) =>
            show({
              _tag: "Site",
              head: {
                title: {
                  name: context.translator.t("Events"),
                  sphereSuffix: true,
                },
              },
              layout: "contained",
              view: (h, kit) =>
                h.div.children(
                  Announcements(h, feed, kit),
                  h.div.id("events").children(Programme(h, feed, kit))
                ),
            })
          ),
  }),
];
