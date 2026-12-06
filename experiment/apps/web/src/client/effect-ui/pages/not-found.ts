import type { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import {
  homeOutline,
  questionMarkCircleOutline,
  wrenchScrewdriverOutline,
} from "../../../ui/icons.js";
import { HOME_PATH } from "../../../ui/paths.js";
import type { NotPortedFlags } from "../../not-found/flags.js";
import { Icon } from "../kit/icon.js";
import { StatusHero } from "../kit/status.js";

const HomeButton = <M>(h: Html.H<M>, { t }: Translator) =>
  h.a
    .attr("href", HOME_PATH)
    .class("btn btn-primary")
    .children(Icon(h, homeOutline, "w-5 h-5"), t("Go to Home"));

export const NotFoundContent = <M>(h: Html.H<M>, translator: Translator) => {
  const { t } = translator;

  return h.div.class("flex-1 flex items-center justify-center").children(
    h.div.class("max-w-screen-sm xl:min-w-[600px] mx-auto px-4").children(
      StatusHero(h, {
        errorCode: "404",
        heading: t("Critical Failure!"),
        icon: questionMarkCircleOutline,
        iconColor: "text-warning",
        lead: t("You rolled a nat 1 on your Navigation check!"),
      }),
      h.p
        .class("text-sm mb-4 text-foreground-muted")
        .children(t("The path you seek has vanished into the mists.")),
      h.p
        .class("mb-6 text-foreground")
        .children(
          t("The page you're looking for doesn't exist or may have moved.")
        ),
      h.div
        .class("flex flex-col sm:flex-row gap-3")
        .children(HomeButton(h, translator))
    )
  );
};

export const NotPortedContent = <M>(
  h: Html.H<M>,
  flags: NotPortedFlags,
  translator: Translator
) =>
  h.div.class("flex-1 flex items-center justify-center").children(
    h.div
      .class("max-w-screen-sm mx-auto px-4")
      .attr("data-not-ported", flags.path)
      .children(
        StatusHero(h, {
          errorCode: "501",
          heading: translator.t("This page has not moved to the new app yet."),
          icon: wrenchScrewdriverOutline,
          iconColor: "text-warning",
          lead: flags.pageName,
        }),
        h.div
          .class("flex flex-col sm:flex-row gap-3")
          .children(HomeButton(h, translator))
      )
  );
