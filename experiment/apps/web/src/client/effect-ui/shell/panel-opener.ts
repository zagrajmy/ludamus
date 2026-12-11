import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { Locale, translator } from "../../../ui/i18n.js";
import { SidebarGlyph } from "../kit/sidebar-glyph.js";
import { SIDEBAR_EVENT } from "./panel-sidebar.js";

export const PanelOpenerMessage = UiSchema.TaggedEnum({
  ClickedOpen: {},
  RequestedSidebar: {},
});

export const RequestSidebar = Command.make("RequestSidebar", {}, () =>
  Effect.sync(() => {
    document.dispatchEvent(new CustomEvent(SIDEBAR_EVENT, { detail: "open" }));
  }).pipe(Effect.as(PanelOpenerMessage.RequestedSidebar()))
);

export const PanelOpener = Html.component({
  message: PanelOpenerMessage,
  model: Schema.Struct({}),
  name: "PanelOpener",
  props: Schema.Struct({ locale: Locale }),
}).make({
  init: () => ({}),
  update: {
    ClickedOpen: ($) => $.run(RequestSidebar.make()),
    RequestedSidebar: ($) => $.model,
  },
  view: (h) =>
    h.button
      .attrs({
        "aria-label": translator(h.props.locale).t("Open navigation"),
        "data-action": "toggle-sidebar",
        type: "button",
      })
      .class(
        "lg:hidden p-2 -ml-2 text-foreground-secondary hover:text-foreground hover:bg-bg-tertiary rounded-lg flex-shrink-0"
      )
      .on("click", PanelOpenerMessage.ClickedOpen())
      .children(SidebarGlyph(h, "size-6")),
});
