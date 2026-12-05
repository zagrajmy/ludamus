import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { Flash } from "../../../ui/flash-message.js";
import type { FlashLevel } from "../../../ui/flash-message.js";
import { Locale, translator } from "../../../ui/i18n.js";
import {
  checkCircleOutline,
  exclamationTriangleOutline,
  informationCircleOutline,
  xMarkOutline,
} from "../../../ui/icons.js";
import { Icon } from "../kit/icon.js";

export const FlashesMessage = UiSchema.TaggedEnum({
  DismissedFlash: { id: Schema.String },
});

const isSticky = (level: FlashLevel) =>
  level === "error" || level === "warning";

const levelIcon = (level: FlashLevel) => {
  if (isSticky(level)) {
    return exclamationTriangleOutline;
  }

  return level === "success" ? checkCircleOutline : informationCircleOutline;
};

const tone: Readonly<Record<FlashLevel, string>> = {
  error: "alert-danger",
  info: "alert-info",
  success: "alert-success",
  warning: "alert-warning",
};

export const Flashes = Html.component({
  message: FlashesMessage,
  model: Schema.Struct({ dismissed: Schema.Array(Schema.String) }),
  name: "Flashes",
  props: Schema.Struct({ flashes: Schema.Array(Flash), locale: Locale }),
}).make({
  init: () => ({ dismissed: [] }),
  update: {
    DismissedFlash: ($, { id }) =>
      $.evolve({ dismissed: [...$.model.dismissed, id] }),
  },
  view: (h, model) => {
    const t = translator(h.props.locale);

    const shown = h.props.flashes.filter(
      (flash) => !model.dismissed.includes(flash.id)
    );

    if (shown.length === 0) {
      return h.text("");
    }

    return h.div
      .class("flash-region")
      .attrs({
        "aria-label": t.t("Notifications"),
        "aria-live": "polite",
        role: "region",
      })
      .children(
        shown.map((flash) =>
          h.div
            .key(flash.id)
            .class(
              "alert backdrop-blur-lg flex items-center",
              tone[flash.level]
            )
            .attrs({
              "aria-live": isSticky(flash.level) ? "assertive" : "polite",
              "data-flash": isSticky(flash.level) ? "sticky" : "transient",
              "data-flash-mounted": "true",
              role: isSticky(flash.level) ? "alert" : "status",
            })
            .children(
              Icon(h, levelIcon(flash.level), "w-5 h-5 mr-3 shrink-0"),
              h.span.class("text-sm").children(flash.text),
              h.button
                .attrs({
                  "aria-label": t.t("Dismiss"),
                  "data-flash-dismiss": "",
                  type: "button",
                })
                .class(
                  "ml-auto pl-3 shrink-0 opacity-70 hover:opacity-100 transition-opacity cursor-pointer"
                )
                .on("click", FlashesMessage.DismissedFlash({ id: flash.id }))
                .children(Icon(h, xMarkOutline, "w-4 h-4"))
            )
        )
      );
  },
});
