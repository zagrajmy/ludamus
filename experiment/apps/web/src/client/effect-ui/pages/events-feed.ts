import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { Locale, translator } from "../../../ui/i18n.js";
import type { Translator } from "../../../ui/i18n.js";
import { calendarDaysOutline, plusOutline } from "../../../ui/icons.js";
import { FeedItem, encounterSharePath } from "../../events-feed/cards.js";
import { EventsFeedFlags } from "../../events-feed/flags.js";
import type { Announcement } from "../../events-feed/flags.js";
import { writeClipboard } from "../../shell/browser.js";
import { LinkButton } from "../kit/button.js";
import { EncounterCard, EventCard, FeedGrid } from "../kit/feed-card.js";
import { Icon } from "../kit/icon.js";

export const createEncounterHref = "/encounters/create/";

export const EventsFeedMessage = UiSchema.TaggedEnum({
  ClickedCopyShareLink: { shareCode: Schema.String },
  CompletedWaitBeforeCopyReset: { shareCode: Schema.String },
  FailedCopyShareLink: { shareCode: Schema.String },
  SucceededCopyShareLink: { shareCode: Schema.String },
});

export const CopyShareLink = Command.make(
  "CopyShareLink",
  { args: { shareCode: Schema.String } },
  ({ shareCode }) =>
    Effect.suspend(() =>
      writeClipboard(
        `${window.location.origin}${encounterSharePath(shareCode)}`
      )
    ).pipe(
      Effect.match({
        onFailure: () => EventsFeedMessage.FailedCopyShareLink({ shareCode }),
        onSuccess: () =>
          EventsFeedMessage.SucceededCopyShareLink({ shareCode }),
      })
    )
);

export const WaitBeforeCopyReset = Command.make(
  "WaitBeforeCopyReset",
  { args: { shareCode: Schema.String } },
  ({ shareCode }) =>
    Effect.sleep("2 seconds").pipe(
      Effect.as(EventsFeedMessage.CompletedWaitBeforeCopyReset({ shareCode }))
    )
);

export const EventsFeedProps = Schema.Struct({
  feed: EventsFeedFlags,
  locale: Locale,
});

const EventsFeedDef = Html.component({
  message: EventsFeedMessage,
  model: Schema.Struct({ copiedShareCode: Schema.NullOr(Schema.String) }),
  name: "EventsFeed",
  props: EventsFeedProps,
});

type H = Html.H<typeof EventsFeedMessage.Type>;

const AnnouncementList = (
  h: H,
  t: Translator,
  announcements: readonly Announcement[]
) =>
  announcements.length > 0 &&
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
          announcements.map((announcement) =>
            h.article
              .key(String(announcement.id))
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

const CreateEncounterButton = (h: H, t: Translator) =>
  LinkButton(h, {
    href: createEncounterHref,
    icon: plusOutline,
    text: t.t("Create Encounter"),
  });

const EmptyFeed = (h: H, t: Translator, canCreateEncounter: boolean) =>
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
            .children(t.t("Nothing scheduled yet")),
          h.p
            .class("text-sm")
            .children(
              t.t(
                "There are no upcoming events or public encounters. Please check back later!"
              )
            )
        ),
      canCreateEncounter &&
        h.div.class("mt-6").children(CreateEncounterButton(h, t))
    );

const Cards = (
  h: H,
  options: Readonly<{
    copiedShareCode: string | null;
    items: readonly FeedItem[];
    showHidden: boolean;
    t: Translator;
  }>
) =>
  options.items.map((item) =>
    FeedItem.match(item, {
      Encounter: ({ card }) =>
        EncounterCard(h, {
          card,
          copied: options.copiedShareCode === card.shareCode,
          onCopyShareLink: EventsFeedMessage.ClickedCopyShareLink({
            shareCode: card.shareCode,
          }),
          translator: options.t,
        }),
      Event: ({ card }) =>
        EventCard(h, {
          card,
          showHidden: options.showHidden,
          translator: options.t,
        }),
    })
  );

const Programme = (
  h: H,
  options: Readonly<{
    copiedShareCode: string | null;
    feed: EventsFeedFlags;
    t: Translator;
  }>
) => {
  const { copiedShareCode, feed, t } = options;
  const { canCreateEncounter, past, showHidden, upcoming } = feed;

  if (upcoming.length === 0 && past.length === 0) {
    return [EmptyFeed(h, t, canCreateEncounter)];
  }

  const cards = (items: readonly FeedItem[]) =>
    Cards(h, { copiedShareCode, items, showHidden, t });

  return [
    h.div
      .class("flex items-center justify-between mb-6")
      .children(
        h.h2
          .class("text-2xl font-bold text-foreground")
          .children(t.t("Upcoming")),
        canCreateEncounter && CreateEncounterButton(h, t)
      ),
    upcoming.length === 0
      ? h.p
          .class("text-sm text-foreground-muted py-4 mb-8")
          .children(t.t("Nothing coming up."))
      : FeedGrid(h, cards(upcoming), "mb-12"),
    past.length > 0 &&
      h.h2
        .class("text-2xl font-bold mb-6 text-foreground")
        .children(t.t("Past")),
    past.length > 0 && FeedGrid(h, cards(past)),
  ];
};

export const EventsFeed = EventsFeedDef.make({
  init: () => ({ copiedShareCode: null }),
  update: {
    ClickedCopyShareLink: ($, { shareCode }) =>
      $.run(CopyShareLink.make({ shareCode })),
    CompletedWaitBeforeCopyReset: ($, { shareCode }) =>
      $.model.copiedShareCode === shareCode
        ? $.evolve({ copiedShareCode: null })
        : $.model,
    FailedCopyShareLink: ($) => $.model,
    SucceededCopyShareLink: ($, { shareCode }) =>
      $.evolve({ copiedShareCode: shareCode }).run(
        WaitBeforeCopyReset.make({ shareCode })
      ),
  },
  view: (h, model) => {
    const t = translator(h.props.locale);

    return h.div.children(
      AnnouncementList(h, t, h.props.feed.announcements),
      h.div.id("events").children(
        Programme(h, {
          copiedShareCode: model.copiedShareCode,
          feed: h.props.feed,
          t,
        })
      )
    );
  },
});
