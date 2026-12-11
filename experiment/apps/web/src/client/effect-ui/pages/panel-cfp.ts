import type { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import { plusOutline } from "../../../ui/icons.js";
import type { CategoryWindow, CfpFlags } from "../../panel/cfp/flags.js";
import type { PanelCurrentEvent } from "../../panel/chrome.js";
import { eventPath } from "../../panel/chrome.js";
import { LinkButton } from "../kit/button.js";
import { ConfirmButton, TableHead, TesseraTable } from "../kit/panel.js";
import { TabShell } from "../kit/tabs.js";
import { IslandSlot } from "../shell/islands.js";
import type { PanelPageView } from "./panel-view.js";

const windowBadge: Readonly<
  Record<CategoryWindow, Readonly<{ className: string; msgid: string }>>
> = {
  active: { className: "bg-green-100 text-green-700", msgid: "Active" },
  closed: { className: "bg-gray-100 text-gray-600", msgid: "Closed" },
  not_set: { className: "bg-gray-100 text-gray-600", msgid: "Not set" },
  upcoming: { className: "bg-blue-100 text-blue-700", msgid: "Upcoming" },
};

export const cfpTabs = (slug: string, t: Translator) => [
  {
    active: true,
    href: eventPath(slug, "cfp/"),
    key: "types",
    label: t.t("Categories"),
  },
  {
    active: false,
    href: eventPath(slug, "cfp/personal-data/"),
    key: "host",
    label: t.t("Host Data Fields"),
  },
  {
    active: false,
    href: eventPath(slug, "cfp/session-fields/"),
    key: "session",
    label: t.t("Session Fields"),
  },
  {
    active: false,
    href: eventPath(slug, "cfp/time-slots/"),
    key: "time_slots",
    label: t.t("Time Slots"),
  },
];

const NewCategory = <M>(h: Html.H<M>, slug: string, t: Translator) =>
  LinkButton(h, {
    href: eventPath(slug, "cfp/create/"),
    icon: plusOutline,
    text: t.t("New Category"),
  });

const CategoryRowView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    category: CfpFlags["categories"][number];
    event: PanelCurrentEvent;
    t: Translator;
  }>
) => {
  const { category, event, t } = options;
  const badge = windowBadge[category.window];

  return h.tr
    .key(category.slug)
    .class("hover:bg-bg-tertiary")
    .children(
      h.td
        .class(
          "px-6 py-4 text-sm font-medium text-foreground max-w-xs truncate"
        )
        .children(category.name),
      h.td
        .class("px-6 py-4 whitespace-nowrap text-sm text-foreground-muted")
        .children(`${category.acceptedCount} / ${category.proposalsCount}`),
      h.td
        .class("px-6 py-4 text-sm text-foreground-muted")
        .children(
          h.span
            .class(
              `inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${badge.className}`
            )
            .children(t.t(badge.msgid)),
          category.windowLabel !== "" &&
            h.span.class("ml-2").children(category.windowLabel)
        ),
      h.td
        .class("px-6 py-4 whitespace-nowrap text-right text-sm font-medium")
        .children(
          h.a
            .attrs({
              "data-row-action": "",
              href: eventPath(event.slug, `cfp/${category.slug}/`),
            })
            .class("text-primary hover:text-primary/80 mr-4")
            .children(t.t("Configure")),
          category.hasProposals
            ? h.span
                .class("text-sm text-foreground-muted")
                .children(t.t("Has proposals"))
            : ConfirmButton(h, {
                class: "text-sm text-danger hover:text-danger/80",
                confirmLabel: t.t("Confirm"),
                eventSlug: event.slug,
                kind: "delete-category",
                label: t.t("Delete"),
                message: t.t("Are you sure you want to delete this category?"),
                next: eventPath(event.slug, "cfp/"),
                target: category.slug,
              })
        )
    );
};

export const cfpView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: CfpFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, flags, t } = options;

  const body =
    flags.categories.length === 0
      ? h.div
          .class("card p-8 text-center")
          .children(
            h.p
              .class("text-foreground-muted mb-4")
              .children(
                t.t(
                  "No categories yet. Add a category to allow facilitators to submit proposals."
                )
              ),
            NewCategory(h, event.slug, t)
          )
      : TesseraTable(h, {
          body: [
            TableHead(h, [
              { label: t.tc("place", "Name") },
              { label: t.t("Accepted") },
              { label: t.t("Submission window") },
              { align: "right", label: t.t("Actions") },
            ]),
            h.tbody
              .class("bg-bg-secondary divide-y divide-border")
              .children(
                flags.categories.map((category) =>
                  CategoryRowView(h, { category, event, t })
                )
              ),
          ],
        });

  return {
    content: [
      TabShell(h, { body: [body], tabs: cfpTabs(event.slug, t) }),
      IslandSlot(h, "panel-confirm"),
    ],
    header: {
      actions: NewCategory(h, event.slug, t),
      subtitle: [`${event.name} · ${t.t("Categories")}`],
      title: t.t("Session configuration"),
    },
  };
};
