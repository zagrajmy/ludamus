import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";

import { Locale, translator } from "../../../../ui/i18n.js";
import { arrowDownTrayMini, calendarDaysMini } from "../../../../ui/icons.js";
import { EventDates } from "../../../event-page/flags.js";
import { Icon } from "../../kit/icon.js";
import { DisclosureMenu, MenuSurface } from "../../kit/menu.js";
import { EventDatesView } from "./hero.js";

export const CalendarMenuMessage = UiSchema.TaggedEnum({
  ToggledCalendarMenu: { isOpen: Schema.Boolean },
});

export const CalendarMenuProps = Schema.Struct({
  dates: EventDates,
  googleCalendarUrl: Schema.String,
  icsUrl: Schema.String,
  locale: Locale,
});

const itemClass =
  "flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors hover:bg-bg-tertiary text-foreground-secondary";

export const CalendarMenu = Html.component({
  message: CalendarMenuMessage,
  model: Schema.Struct({ isOpen: Schema.Boolean }),
  name: "CalendarMenu",
  props: CalendarMenuProps,
}).make({
  init: () => ({ isOpen: false }),
  subscriptions: ($) => [
    $.model.isOpen &&
      HtmlSubscription.onDocument("keydown", ({ key }) =>
        key === "Escape"
          ? CalendarMenuMessage.ToggledCalendarMenu({ isOpen: false })
          : undefined
      ),
  ],
  update: {
    ToggledCalendarMenu: ($, { isOpen }) => $.evolve({ isOpen }),
  },
  view: (h, model) => {
    const t = translator(h.props.locale);

    return DisclosureMenu(h, {
      hover: true,
      id: "event-calendar-menu",
      isOpen: model.isOpen,
      onToggle: (isOpen) => CalendarMenuMessage.ToggledCalendarMenu({ isOpen }),
      panel: MenuSurface(h, {
        children: [
          h.a
            .key("google")
            .attr("href", h.props.googleCalendarUrl)
            .attr("target", "_blank")
            .attr("rel", "noopener")
            .class(itemClass)
            .children(
              Icon(h, calendarDaysMini, "w-4 h-4 opacity-60"),
              t.t("Google Calendar")
            ),
          h.a
            .key("ics")
            .attr("href", h.props.icsUrl)
            .class(itemClass)
            .children(
              Icon(h, arrowDownTrayMini, "w-4 h-4 opacity-60"),
              t.t("Other calendars (.ics)")
            ),
        ],
        extraClass:
          "min-w-52 p-1 rounded-xl border border-border bg-bg-secondary shadow-(--shadow-elevated)",
        isOpen: model.isOpen,
        origin: "origin-top",
      }),
      panelClass: "absolute top-full z-50 pt-2 left-0",
      trigger: [
        h.div
          .class(
            "w-8 h-8 bg-coral-100 dark:bg-coral-900/30 rounded-lg flex items-center justify-center shrink-0"
          )
          .children(Icon(h, calendarDaysMini, "w-4 h-4 text-coral-600")),
        EventDatesView(h, { dates: h.props.dates, t }),
        h.span.class("sr-only").children(t.t("Add to calendar")),
      ],
      triggerClass:
        "cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary flex items-center gap-2 text-left",
    });
  },
});
