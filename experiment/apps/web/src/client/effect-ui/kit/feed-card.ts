import { Option } from "effect";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import type { DateLeaf, Translator } from "../../../ui/i18n.js";
import type { IconData } from "../../../ui/icon.js";
import {
  clipboardDocumentSolid,
  eyeSlashOutline,
  linkOutline,
  lockClosedOutline,
  mapPinOutline,
  pencilSquareOutline,
  puzzlePieceOutline,
  squares2x2Outline,
  usersOutline,
} from "../../../ui/icons.js";
import { eventPath } from "../../../ui/paths.js";
import { copyPopoverClass } from "../../../ui/surfaces.js";
import {
  EncounterAttendance,
  encounterSharePath,
} from "../../events-feed/cards.js";
import type {
  FeedEncounterCard,
  FeedEventCard,
} from "../../events-feed/cards.js";
import { Icon } from "./icon.js";

type FeedTagTone = "quiet" | "secondary" | "state";

const FEED_TAG_TONE_CLASS = {
  quiet: "text-foreground-muted",
  secondary: "text-foreground-secondary",
  state: "text-coral-700 dark:text-coral-300",
} satisfies Readonly<Record<FeedTagTone, string>>;

const cardFrame =
  "relative flex flex-col rounded-2xl border border-neutral-200/50 bg-bg-secondary ring-offset-[.5px] ring-offset-background duration-100 dark:border-neutral-700/50";

const footerRow =
  "border-t border-neutral-200/50 pt-3 text-sm text-foreground-secondary dark:border-neutral-700/50";

const FeedTag = <M>(
  h: Html.H<M>,
  options: Readonly<{
    icon?: IconData;
    label: string;
    tone: FeedTagTone;
    truncate?: boolean;
  }>
) =>
  h.span
    .class(
      "inline-flex min-h-3.5 items-center gap-[5px] whitespace-nowrap text-[13px] font-medium",
      options.truncate === true ? "min-w-0 shrink" : "shrink-0",
      FEED_TAG_TONE_CLASS[options.tone]
    )
    .children(
      options.icon !== undefined &&
        Icon(h, options.icon, "size-3.5 -translate-y-[1.5px]"),
      h.span
        .class(
          "text-box-trim-both",
          options.truncate === true && "min-w-0 overflow-x-clip text-ellipsis"
        )
        .children(options.label)
    );

const TagRow = <M, C extends View.Children<M>>(h: Html.H<M>, tags: C) =>
  h.div
    .class("ml-[70px] flex min-h-7 min-w-0 items-end justify-end gap-x-3.5")
    .children(tags);

const DateLeafView = <M>(h: Html.H<M>, leaf: DateLeaf) =>
  h.time
    .attr("datetime", leaf.datetime)
    .class(
      "relative flex w-[58px] flex-col items-center overflow-hidden rounded-[7px] bg-bg-secondary text-center leading-none tabular-nums text-foreground shadow-[0_3px_10px_rgb(60_40_20/.10),0_1px_2px_rgb(60_40_20/.08)] ring-1 ring-black/8 dark:bg-bg-tertiary dark:shadow-[0_6px_16px_rgb(0_0_0/.32)] dark:ring-white/8"
    )
    .children(
      h.span.class("sr-only").children(leaf.label),
      h.span
        .attr("aria-hidden", "true")
        .class(
          "self-stretch whitespace-nowrap bg-coral-600 pt-1 font-bold uppercase text-white dark:bg-coral-700",
          leaf.bandIsLong
            ? "pb-1 text-[9px] tracking-[.02em]"
            : "pb-[3px] text-[10px] tracking-[.12em]"
        )
        .children(leaf.band),
      h.span
        .attr("aria-hidden", "true")
        .class(
          "whitespace-nowrap font-bold",
          leaf.isRange
            ? "pt-2 pb-px text-base tracking-[-.045em]"
            : "pt-1.5 text-[26px] tracking-[-.02em]",
          leaf.isSunday && "text-coral-700 dark:text-coral-400"
        )
        .children(leaf.day),
      h.span
        .attr("aria-hidden", "true")
        .class(
          "mt-[3px] whitespace-nowrap font-semibold uppercase",
          leaf.isRange ? "text-[9px]" : "text-[10px] tracking-[.06em]",
          leaf.isToday
            ? "text-coral-700 dark:text-coral-300"
            : "text-foreground-muted"
        )
        .children(leaf.weekday),
      h.span
        .attr("aria-hidden", "true")
        .class(
          "mt-[7px] self-stretch whitespace-nowrap border-t border-dashed border-warm-300 pt-[5px] pb-1.5 text-xs font-semibold dark:border-neutral-600",
          leaf.isOngoing && "text-coral-700 dark:text-coral-300"
        )
        .children(leaf.hour)
    );

const FeedCover = <M>(h: Html.H<M>, leaf: DateLeaf, url: string) =>
  h.div
    .class("relative")
    .children(
      h.div
        .class(
          "mx-1 mt-1 rounded-xl bg-cover bg-center [--bg-tint:transparent] dark:[--bg-tint:hsl(0_0_15%/.15)] aspect-[2/1]"
        )
        .attr(
          "style",
          `background-image: linear-gradient(to bottom, var(--bg-tint), var(--bg-tint)), url('${url.replaceAll("'", "%27")}');`
        ),
      h.div
        .class("absolute left-4 -bottom-7 z-10")
        .children(DateLeafView(h, leaf))
    );

const CardTitle = <M>(h: Html.H<M>, title: string) =>
  h.h3
    .class("mt-3.5 text-lg font-semibold leading-tight text-foreground")
    .children(title);

const hiddenEventTag = <M>(
  h: Html.H<M>,
  card: FeedEventCard,
  translator: Translator
) => {
  if (card.isLinkOnly) {
    return FeedTag(h, {
      icon: linkOutline,
      label: translator.t("Link only"),
      tone: "quiet",
    });
  }

  return (
    card.isUnpublished &&
    FeedTag(h, {
      icon: eyeSlashOutline,
      label: translator.t("Unpublished"),
      tone: "quiet",
    })
  );
};

export const EventCard = <M>(
  h: Html.H<M>,
  options: Readonly<{
    card: FeedEventCard;
    showHidden: boolean;
    translator: Translator;
  }>
) => {
  const { card, translator } = options;

  return h.a
    .key(`event-${card.slug}`)
    .attr("href", eventPath(card.slug))
    .class(
      cardFrame,
      "hover:ring-1 hover:ring-neutral-200 dark:hover:ring-neutral-600"
    )
    .children(
      FeedCover(h, card.leaf, card.coverUrl),
      h.div.class("flex flex-1 flex-col px-4 pb-4").children(
        TagRow(h, [
          options.showHidden && hiddenEventTag(h, card, translator),
          card.isProposalActive &&
            FeedTag(h, {
              icon: pencilSquareOutline,
              label: translator.t("Proposals open"),
              tone: "state",
            }),
        ]),
        CardTitle(h, card.name),
        card.descriptionText !== "" &&
          h.p
            .class("mt-1.5 line-clamp-2 text-sm text-foreground-secondary")
            .children(card.descriptionText),
        h.div
          .class("mt-auto pt-4")
          .children(
            h.div
              .class("flex items-center gap-1.5", footerRow)
              .children(
                Icon(h, squares2x2Outline, "h-4 w-4"),
                h.span
                  .class("text-box-trim-both")
                  .children(
                    translator.n(
                      "%(counter)s session",
                      "%(counter)s sessions",
                      card.sessionCount,
                      { counter: card.sessionCount }
                    )
                  )
              )
          )
      )
    );
};

const attendanceLabel = (
  attendance: EncounterAttendance,
  translator: Translator
) =>
  EncounterAttendance.match(attendance, {
    Attending: ({ count }) => `${count} ${translator.t("attending")}`,
    Full: () => translator.t("Full"),
    SignedUp: ({ count, max }) =>
      translator.t("%(count)s of %(max)s signed up", { count, max }),
    SpotsLeft: ({ left }) =>
      translator.n("%(counter)s spot left", "%(counter)s spots left", left, {
        counter: left,
      }),
  });

const SecondaryLine = <M>(h: Html.H<M>, text: string) =>
  h.p.class("mt-1.5 text-sm text-foreground-secondary").children(text);

const hostOrPlaceLine = <M>(
  h: Html.H<M>,
  card: FeedEncounterCard,
  translator: Translator
) => {
  if (card.isMine) {
    return Option.isSome(card.place) && SecondaryLine(h, card.place.value);
  }

  return (
    Option.isSome(card.organizerName) &&
    SecondaryLine(
      h,
      translator.t("Hosted by %(name)s", { name: card.organizerName.value })
    )
  );
};

export const CopyShareLinkButton = <M>(
  h: Html.H<M>,
  options: Readonly<{
    copied: boolean;
    onCopy: M | undefined;
    sharePath: string;
    translator: Translator;
  }>
) => {
  const button = h.button
    .attr("type", "button")
    .class("btn btn-secondary text-sm w-full");

  return (
    options.onCopy === undefined
      ? button.attrs({
          "data-copy-done": options.translator.t("Copied!"),
          "data-copy-key": `share-${options.sharePath}`,
          "data-copy-text": options.sharePath,
        })
      : button.on("click", options.onCopy)
  ).children(
    Icon(h, clipboardDocumentSolid, "h-4 w-4 flex-shrink-0"),
    h.span.class("truncate").children(options.sharePath),
    h.span
      .attrs({
        "aria-live": "polite",
        "data-copy-popover": "",
        "data-show": options.copied ? "" : undefined,
        role: "status",
      })
      .class(copyPopoverClass)
      .children(options.copied ? options.translator.t("Copied!") : "")
  );
};

export const EncounterCard = <M>(
  h: Html.H<M>,
  options: Readonly<{
    card: FeedEncounterCard;
    copyButton?: View.Input<M>;
    translator: Translator;
  }>
) => {
  const { card, translator } = options;
  const sharePath = encounterSharePath(card.shareCode);

  return h.div
    .key(`encounter-${card.shareCode}`)
    .class(
      cardFrame,
      "has-[>a:hover]:ring-1 has-[>a:hover]:ring-neutral-200 dark:has-[>a:hover]:ring-neutral-600"
    )
    .children(
      h.a
        .attr("href", sharePath)
        .class("flex flex-1 flex-col rounded-2xl")
        .children(
          FeedCover(h, card.leaf, card.coverUrl),
          h.div.class("flex flex-1 flex-col px-4 pb-4").children(
            TagRow(h, [
              card.isMine &&
                FeedTag(h, {
                  label: translator.t("You organize"),
                  tone: "state",
                }),
              Option.isSome(card.game) &&
                FeedTag(h, {
                  icon: puzzlePieceOutline,
                  label: card.game.value,
                  tone: "secondary",
                  truncate: true,
                }),
            ]),
            CardTitle(h, card.title),
            hostOrPlaceLine(h, card, translator),
            h.div
              .class("mt-auto pt-4")
              .children(
                h.div
                  .class(
                    "flex min-w-0 items-center justify-between gap-3",
                    footerRow
                  )
                  .children(
                    !card.isMine &&
                      Option.isSome(card.place) &&
                      h.span
                        .class("flex min-w-0 items-center gap-1.5")
                        .children(
                          Icon(h, mapPinOutline, "h-4 w-4"),
                          h.span.class("truncate").children(card.place.value)
                        ),
                    h.span
                      .class("flex shrink-0 items-center gap-1.5")
                      .children(
                        Icon(h, usersOutline, "h-4 w-4"),
                        h.span
                          .class("text-box-trim-both")
                          .children(
                            attendanceLabel(card.attendance, translator)
                          )
                      ),
                    card.isMine &&
                      !card.isPublic &&
                      h.span
                        .class(
                          "flex shrink-0 items-center gap-1.5 text-foreground-muted"
                        )
                        .children(
                          Icon(h, lockClosedOutline, "h-4 w-4"),
                          h.span
                            .class("text-box-trim-both")
                            .children(translator.t("Link only"))
                        )
                  )
              )
          )
        ),
      card.isMine &&
        (options.copyButton ??
          CopyShareLinkButton(h, {
            copied: false,
            onCopy: undefined,
            sharePath,
            translator,
          }))
    );
};

export const FeedGrid = <M, C extends View.Children<M>>(
  h: Html.H<M>,
  cards: C,
  extraClass?: string
) =>
  h.div
    .class("grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6", extraClass)
    .children(cards);
