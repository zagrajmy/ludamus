import type { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import { arrowLeftOutline } from "../../../ui/icons.js";
import { HOME_PATH } from "../../../ui/paths.js";
import { Icon } from "../kit/icon.js";

export const rawHtmlSlot = "RAW-HTML-SLOT-4E1D9C";

export const ContentPageContent = <M>(h: Html.H<M>, { t }: Translator) =>
  h.div.class("max-w-3xl mx-auto w-full").children(
    h.div
      .class("card")
      .children(
        h.div
          .class("card-body prose max-w-none text-foreground")
          .children(rawHtmlSlot)
      ),
    h.div.class("mt-6 text-center").children(
      h.a
        .attr("href", HOME_PATH)
        .class("btn btn-secondary")
        .children(Icon(h, arrowLeftOutline, "w-4 h-4"), t("Back to Home"))
    )
  );
