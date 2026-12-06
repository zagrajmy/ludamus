import { Effect, Option, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";

import { cx } from "../../../ui/cx.js";
import type { Translator } from "../../../ui/i18n.js";
import { Locale, translator } from "../../../ui/i18n.js";
import { ellipsisVerticalOutline } from "../../../ui/icons.js";
import { menuSurfaceClass } from "../../../ui/surfaces.js";
import type { PanelCurrentEvent } from "../../panel/chrome.js";
import { eventPath } from "../../panel/chrome.js";
import type { ProposalDetailFlags } from "../../panel/proposals/flags.js";
import type { SessionStatusValue } from "../../panel/schemas.js";
import { SessionStatusSchema } from "../../panel/schemas.js";
import { LinkButton } from "../kit/button.js";
import { Icon } from "../kit/icon.js";
import { ConfirmButton, RunButton } from "../kit/panel.js";
import { StatusBadge } from "../kit/session-status.js";
import { TabShell } from "../kit/tabs.js";
import { IslandSlot } from "../shell/islands.js";
import { panelCrumbs } from "../shell/panel-frame.js";
import type { PanelPageView } from "./panel-view.js";

type Transition = Readonly<{ label: string; status: SessionStatusValue }>;

type Flow = Readonly<{
  menu: readonly Transition[];
  primary: Option.Option<Transition>;
}>;

const flowOf = (status: SessionStatusValue, t: Translator): Flow => {
  const accept: Transition = { label: t.t("Accept"), status: "accepted" };

  const pending: Transition = {
    label: t.t("Move to pending"),
    status: "pending",
  };

  const hold: Transition = { label: t.t("Hold"), status: "on_hold" };
  const reject: Transition = { label: t.t("Reject"), status: "rejected" };

  const flows: Readonly<Record<SessionStatusValue, Flow>> = {
    accepted: { menu: [pending, hold, reject], primary: Option.none() },
    on_hold: { menu: [pending, reject], primary: Option.some(accept) },
    pending: { menu: [hold, reject], primary: Option.some(accept) },
    rejected: { menu: [accept, hold], primary: Option.some(pending) },
  };

  return flows[status];
};

const detailUrl = (
  flags: Pick<ProposalDetailFlags, "backUrl" | "eventSlug" | "id">
) => {
  const base = `/panel/event/${flags.eventSlug}/proposals/${flags.id}/`;
  const defaultBack = `/panel/event/${flags.eventSlug}/proposals/`;

  return flags.backUrl === defaultBack
    ? base
    : `${base}?${new URLSearchParams({ next: flags.backUrl }).toString()}`;
};

const Card = <M>(
  h: Html.H<M>,
  options: Readonly<{
    body: View.Children<M, never>;
    class?: string;
    title: string;
  }>
) =>
  h.div
    .class(cx("card mb-6", options.class))
    .children(
      h.div
        .class("card-body")
        .children(
          h.h3
            .class("text-sm font-medium text-foreground-muted mb-2")
            .children(options.title),
          options.body
        )
    );

const Fact = <M>(h: Html.H<M>, term: string, value: string) =>
  h.div.children(
    h.dt.class("text-xs text-foreground-muted").children(term),
    h.dd.class("text-foreground").children(value)
  );

export const ProposalMenuProps = Schema.Struct({
  eventSlug: Schema.String,
  items: Schema.Array(
    Schema.Struct({ label: Schema.String, status: SessionStatusSchema })
  ),
  locale: Locale,
  next: Schema.String,
  proposalId: Schema.Int,
});

export const ProposalMenuMessage = UiSchema.TaggedEnum({
  Closed: { refocus: Schema.Boolean },
  CompletedFocus: {},
  Opened: { focusFirst: Schema.Boolean },
});

const MENU_ID = "proposal-actions-menu";

export const FocusFirstItem = Command.make("FocusFirstItem", {}, () =>
  Effect.sleep("0 millis").pipe(
    Effect.andThen(
      Effect.sync(() => {
        document.querySelector<HTMLElement>(`#${MENU_ID} button`)?.focus();
      })
    ),
    Effect.as(ProposalMenuMessage.CompletedFocus())
  )
);

export const FocusMenuButton = Command.make("FocusMenuButton", {}, () =>
  Effect.sync(() => {
    document
      .querySelector<HTMLElement>(`[aria-controls="${MENU_ID}"]`)
      ?.focus();
  }).pipe(Effect.as(ProposalMenuMessage.CompletedFocus()))
);

const opensMenu = (key: string) =>
  key === "Enter" || key === " " || key === "ArrowDown";

export const ProposalMenu = Html.component({
  message: ProposalMenuMessage,
  model: Schema.Struct({ isOpen: Schema.Boolean }),
  name: "ProposalMenu",
  props: ProposalMenuProps,
}).make({
  init: () => ({ isOpen: false }),
  update: {
    Closed: ($, { refocus }) =>
      refocus
        ? $.evolve({ isOpen: false }).run(FocusMenuButton.make())
        : $.evolve({ isOpen: false }),
    CompletedFocus: ($) => $.model,
    Opened: ($, { focusFirst }) =>
      focusFirst
        ? $.evolve({ isOpen: true }).run(FocusFirstItem.make())
        : $.evolve({ isOpen: true }),
  },
  view: (h, model) => {
    const t = translator(h.props.locale);

    return h.div
      .class("relative")
      .attr("data-menu", "")
      .on(
        "keydown",
        ({ key }) =>
          key === "Escape" && model.isOpen
            ? ProposalMenuMessage.Closed({ refocus: true })
            : undefined,
        { preventDefault: true }
      )
      .on("focusout", ({ within }) =>
        within ? undefined : ProposalMenuMessage.Closed({ refocus: false })
      )
      .children(
        h.button
          .attrs({
            "aria-controls": MENU_ID,
            "aria-expanded": model.isOpen ? "true" : "false",
            "data-menu-button": "",
            type: "button",
          })
          .class(
            "cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary btn btn-secondary px-4 py-2 text-sm"
          )
          .on(
            "click",
            model.isOpen
              ? ProposalMenuMessage.Closed({ refocus: false })
              : ProposalMenuMessage.Opened({ focusFirst: false })
          )
          .on(
            "keydown",
            ({ key }) =>
              opensMenu(key) && !model.isOpen
                ? ProposalMenuMessage.Opened({ focusFirst: true })
                : undefined,
            { preventDefault: true }
          )
          .children(
            h.span.class("btn-label").children(t.t("More")),
            Icon(h, ellipsisVerticalOutline, "w-4 h-4")
          ),
        h.div
          .id(MENU_ID)
          .attr("data-menu-panel", "")
          .attr("hidden", model.isOpen ? undefined : "")
          .class("absolute top-full z-50 pt-2 right-0")
          .children(
            h.div
              .attr("data-menu-surface", "")
              .attr("data-menu-visible", model.isOpen ? "" : undefined)
              .class(
                menuSurfaceClass({
                  extraClass:
                    "min-w-52 p-1 rounded-xl border border-border bg-bg-secondary shadow-(--shadow-elevated)",
                  isOpen: model.isOpen,
                  origin: "origin-top",
                })
              )
              .children(
                h.props.items.map((item) =>
                  h.button
                    .key(item.status)
                    .attrs({
                      "data-event-slug": h.props.eventSlug,
                      "data-menu-item": "",
                      "data-next": h.props.next,
                      "data-panel-run": "change-status",
                      "data-status": item.status,
                      "data-target": String(h.props.proposalId),
                      type: "button",
                    })
                    .class(
                      "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-foreground-secondary transition-colors hover:bg-bg-tertiary focus-visible:bg-bg-tertiary focus-visible:outline-none"
                    )
                    .on("click", ProposalMenuMessage.Closed({ refocus: false }))
                    .children(item.label)
                )
              )
          )
      );
  },
});

export const menuPropsOf = (
  flags: ProposalDetailFlags,
  options: Readonly<{ locale: typeof Locale.Type; t: Translator }>
) => ({
  eventSlug: flags.eventSlug,
  items: flowOf(flags.status, options.t).menu,
  locale: options.locale,
  next: detailUrl(flags),
  proposalId: flags.id,
});

const ProposalActions = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: ProposalDetailFlags;
    t: Translator;
  }>
) => {
  const { event, flags, t } = options;
  const isScheduled = flags.scheduled !== "";
  const flow = flowOf(flags.status, t);

  const editHref = `${eventPath(event.slug, `proposals/${flags.id}/edit/`)}?${new URLSearchParams({ next: flags.backUrl }).toString()}`;

  return h.div.class("flex flex-wrap items-center gap-2").children(
    StatusBadge(h, { isScheduled, status: flags.status, t }),
    LinkButton(h, {
      href: editHref,
      text: t.t("Edit"),
      variant: "secondary",
    }),
    !isScheduled &&
      Option.match(flow.primary, {
        onNone: () => false,
        onSome: (primary) =>
          RunButton(h, {
            class: "btn btn-primary px-4 py-2 text-sm max-md:w-full",
            eventSlug: event.slug,
            kind: "change-status",
            label: primary.label,
            next: detailUrl(flags),
            status: primary.status,
            target: String(flags.id),
          }),
      }),
    !isScheduled && IslandSlot(h, "proposal-menu")
  );
};

export const proposalDetailView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: ProposalDetailFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, flags, t } = options;

  const body = [
    h.div
      .class(
        "mb-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground-muted"
      )
      .children(
        h.span.children(
          `${t.t("Slug")}: `,
          h.span.class("font-mono select-all").children(flags.slug)
        ),
        h.span.children(`${t.t("Created")}: ${flags.createdLabel}`),
        h.span.children(`${t.t("Last modified")}: ${flags.modifiedLabel}`)
      ),
    flags.scheduled !== "" &&
      h.div
        .class("card mb-6")
        .children(
          h.div
            .class(
              "card-body flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between"
            )
            .children(
              h.p.class("text-sm text-foreground").children(flags.scheduled)
            )
        ),
    h.div
      .class("card mb-6")
      .children(
        h.div
          .class("card-body")
          .children(
            h.h3
              .class("text-sm font-medium text-foreground-muted mb-2")
              .children(t.t("Presenter")),
            h.p.class("text-foreground").children(flags.facilitatorName),
            flags.presenter !== "" &&
              h.p
                .attr("data-ph-mask", "")
                .class("text-foreground-muted text-sm mt-1")
                .children(flags.presenter),
            flags.contactEmail !== "" &&
              h.dl
                .class("mt-3")
                .children(
                  h.dt
                    .class("text-xs text-foreground-muted")
                    .children(t.t("Contact Email")),
                  h.dd
                    .class("text-foreground")
                    .children(
                      h.a
                        .attr("href", `mailto:${flags.contactEmail}`)
                        .class("text-primary hover:underline")
                        .children(flags.contactEmail)
                    )
                )
          )
      ),
    flags.coverUrl !== "" &&
      h.div.class("card mb-6 overflow-hidden").children(
        h.img
          .attrs({
            alt: flags.title,
            height: "540",
            src: flags.coverUrl,
            width: "960",
          })
          .class("aspect-video w-full object-cover")
      ),
    flags.description !== "" &&
      Card(h, {
        body: [
          h.p
            .class("text-foreground whitespace-pre-wrap")
            .children(flags.description),
        ],
        title: t.t("Description"),
      }),
    Card(h, {
      body: [
        h.dl
          .class("grid grid-cols-2 gap-4")
          .children(
            flags.categoryName !== "" &&
              Fact(h, t.t("Category"), flags.categoryName),
            Fact(h, t.t("Participants Limit"), String(flags.participantsLimit)),
            flags.durationLabel !== "" &&
              Fact(h, t.t("Duration"), flags.durationLabel),
            flags.minAge !== 0 &&
              Fact(h, t.t("Minimum Age"), String(flags.minAge))
          ),
      ],
      title: t.t("Details"),
    }),
    flags.tracks.length > 0 &&
      Card(h, {
        body: [
          h.div.class("flex flex-wrap gap-2").children(
            flags.tracks.map((track) =>
              h.a
                .key(track.slug)
                .attr(
                  "href",
                  eventPath(event.slug, `tracks/${track.slug}/edit/`)
                )
                .class(
                  "inline-flex items-center rounded-full border border-border px-3 py-1 text-sm text-foreground hover:border-primary hover:text-primary"
                )
                .children(track.name)
            )
          ),
        ],
        title: t.t("Tracks"),
      }),
    flags.preferredSlots.length > 0 &&
      Card(h, {
        body: [
          h.ul
            .class("space-y-1")
            .children(
              flags.preferredSlots.map((slot) =>
                h.li.class("text-foreground text-sm").children(slot)
              )
            ),
        ],
        title: t.t("Preferred time slots"),
      }),
    flags.fieldValues.length > 0 &&
      Card(h, {
        body: [
          h.dl
            .class("space-y-3")
            .children(
              flags.fieldValues.map((value) => Fact(h, value.term, value.value))
            ),
        ],
        title: t.t("Session Fields"),
      }),
    h.div.class("card mb-6").children(
      h.div.class("card-body").children(
        h.h3
          .class("text-sm font-medium text-foreground-muted mb-4")
          .children(t.t("Facilitators")),
        flags.facilitators.length === 0
          ? h.p
              .class("text-foreground-muted text-sm")
              .children(t.t("No facilitators assigned."))
          : h.ul.class("space-y-1").children(
              flags.facilitators.map((facilitator) =>
                h.li
                  .key(facilitator.slug)
                  .class("text-sm")
                  .children(
                    h.a
                      .attr(
                        "href",
                        eventPath(
                          event.slug,
                          `facilitators/${facilitator.slug}/`
                        )
                      )
                      .class("text-primary hover:underline")
                      .children(facilitator.name)
                  )
              )
            )
      )
    ),
    h.section
      .class(
        "mt-8 flex flex-col gap-3 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between"
      )
      .children(
        h.div.children(
          h.h3
            .class("text-sm font-medium text-foreground")
            .children(t.t("Delete proposal")),
          h.p
            .class("mt-1 text-sm text-foreground-muted")
            .children(
              t.t(
                "It will disappear from the event and timetable. You can restore it from the proposals list."
              )
            )
        ),
        ConfirmButton(h, {
          class: "btn btn-danger px-3 py-1.5 text-xs gap-1.5 rounded-xl",
          confirmLabel: t.t("Delete proposal"),
          eventSlug: event.slug,
          kind: "delete-proposal",
          label: t.t("Delete proposal"),
          message: t.t(
            "Are you sure you want to delete this proposal? It will disappear from the event and timetable."
          ),
          next: eventPath(event.slug, "proposals/"),
          target: String(flags.id),
        })
      ),
    IslandSlot(h, "panel-confirm"),
  ];

  return {
    content: [
      TabShell(h, {
        body,
        tabs: [
          {
            active: true,
            href: eventPath(event.slug, `proposals/${flags.id}/`),
            key: "details",
            label: t.t("Details"),
          },
          {
            active: false,
            href: eventPath(event.slug, `proposals/${flags.id}/history/`),
            key: "history",
            label: t.t("Change history"),
          },
        ],
      }),
    ],
    header: {
      actions: ProposalActions(h, { event, flags, t }),
      subtitle: panelCrumbs(h, {
        backHref: flags.backUrl,
        backLabel: t.t("Proposals"),
        eventName: event.name,
        eventSlug: event.slug,
      }),
      title: flags.title,
    },
  };
};
