import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { encounterSharePath, FeedItem } from "../../ui/feed-card.js";
import { Locale, translator } from "../../ui/i18n.js";
import type { Translator } from "../../ui/i18n.js";
import { EventsFeedFlags } from "../events-feed/flags.js";
import type { Announcement } from "../events-feed/flags.js";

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
    Effect.tryPromise(async () => {
      await navigator.clipboard.writeText(
        `${window.location.origin}${encounterSharePath(shareCode)}`
      );
    }).pipe(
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

const EventsFeedDef = Html.component({
  message: EventsFeedMessage,
  model: Schema.Struct({ copiedShareCode: Schema.NullOr(Schema.String) }),
  name: "EventsFeed",
  props: Schema.Struct({ feed: EventsFeedFlags, locale: Locale }),
});

type H = Html.H<typeof EventsFeedMessage.Type>;

const announcementList = (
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

const card = (h: H, copiedShareCode: string | null, item: FeedItem) =>
  FeedItem.match(item, {
    Encounter: ({ card: encounter }) =>
      h.div.key(`encounter-${encounter.shareCode}`).children(
        h.a
          .attr("href", encounterSharePath(encounter.shareCode))
          .children(h.h3.children(encounter.title)),
        encounter.isMine &&
          h.button
            .attr("type", "button")
            .class("btn btn-secondary text-sm w-full")
            .on(
              "click",
              EventsFeedMessage.ClickedCopyShareLink({
                shareCode: encounter.shareCode,
              })
            )
            .children(
              encounterSharePath(encounter.shareCode),
              h.span
                .attr("role", "status")
                .attr("aria-live", "polite")
                .children(
                  copiedShareCode === encounter.shareCode ? "Copied!" : ""
                )
            )
      ),
    Event: ({ card: event }) =>
      h.a
        .key(`event-${event.slug}`)
        .attr("href", `/event/${event.slug}/`)
        .children(h.h3.children(event.name)),
  });

const grid = (
  h: H,
  copiedShareCode: string | null,
  items: readonly FeedItem[]
) =>
  h.div
    .class("grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6")
    .children(items.map((item) => card(h, copiedShareCode, item)));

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
    const { feed, locale } = h.props;
    const t = translator(locale);
    const isEmpty = feed.upcoming.length === 0 && feed.past.length === 0;

    return h.div.children(
      announcementList(h, t, feed.announcements),
      h.div
        .id("events")
        .children(
          isEmpty && h.h2.children(t.t("Nothing scheduled yet")),
          !isEmpty &&
            h.h2
              .class("text-2xl font-bold text-foreground")
              .children(t.t("Upcoming")),
          !isEmpty &&
            feed.upcoming.length === 0 &&
            h.p.children(t.t("Nothing coming up.")),
          feed.upcoming.length > 0 &&
            grid(h, model.copiedShareCode, feed.upcoming),
          feed.past.length > 0 &&
            h.h2
              .class("text-2xl font-bold mb-6 text-foreground")
              .children(t.t("Past")),
          feed.past.length > 0 && grid(h, model.copiedShareCode, feed.past)
        )
    );
  },
});
