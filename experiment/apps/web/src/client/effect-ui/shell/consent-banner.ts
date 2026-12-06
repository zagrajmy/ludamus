import { Effect, Option, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { Locale, translator } from "../../../ui/i18n.js";
import { PRIVACY_POLICY_PATH } from "../../../ui/paths.js";
import {
  ConsentChoice,
  consentStorageKey,
  readStorage,
  writeStorage,
} from "../../shell/browser.js";
import { Button } from "../kit/button.js";

export const ConsentBannerMessage = UiSchema.TaggedEnum({
  ChoseConsent: { choice: ConsentChoice },
  StoredConsent: {},
  SucceededReadStoredConsent: { isAnswered: Schema.Boolean },
});

export const ReadStoredConsent = Command.make("ReadStoredConsent", {}, () =>
  readStorage(consentStorageKey).pipe(
    Effect.map((stored) =>
      ConsentBannerMessage.SucceededReadStoredConsent({
        isAnswered: Option.isSome(stored),
      })
    )
  )
);

export const StoreConsent = Command.make(
  "StoreConsent",
  { args: { choice: ConsentChoice } },
  ({ choice }) =>
    writeStorage(consentStorageKey, Option.some(choice)).pipe(
      Effect.as(ConsentBannerMessage.StoredConsent())
    )
);

export const ConsentBanner = Html.component({
  message: ConsentBannerMessage,
  model: Schema.Struct({ isAnswered: Schema.Boolean }),
  name: "ConsentBanner",
  props: Schema.Struct({ locale: Locale }),
}).make({
  init: ($) => $.set({ isAnswered: false }).run(ReadStoredConsent.make()),
  update: {
    ChoseConsent: ($, { choice }) =>
      $.evolve({ isAnswered: true }).run(StoreConsent.make({ choice })),
    StoredConsent: ($) => $.model,
    SucceededReadStoredConsent: ($, { isAnswered }) => $.evolve({ isAnswered }),
  },
  view: (h, model) => {
    const t = translator(h.props.locale);

    const choice = (value: typeof ConsentChoice.Type, text: string) =>
      Button(h, {
        text,
        variant: value === "accepted" ? "primary" : "secondary",
      })
        .attr("data-consent-choice", value)
        .on("click", ConsentBannerMessage.ChoseConsent({ choice: value }));

    if (model.isAnswered) {
      return h.text("");
    }

    return h.div
      .class("sticky bottom-(--toolbar-cover) z-70 h-0 shrink-0")
      .children(
        h.section
          .id("consent-banner")
          .class(
            "consent-banner absolute bottom-3 left-3 right-3 sm:bottom-4 sm:left-4 sm:right-auto sm:max-w-sm rounded-2xl border border-border bg-bg-secondary/95 backdrop-blur-lg shadow-lg"
          )
          .attr("aria-label", t.t("Cookie consent"))
          .children(
            h.div
              .class("p-4 flex flex-col gap-3")
              .children(
                h.div
                  .class("flex items-start gap-2.5")
                  .children(
                    h.span
                      .class(
                        "text-xl leading-none translate-y-[-.25px] shrink-0"
                      )
                      .attr("aria-hidden", "true")
                      .children("🍪"),
                    h.p
                      .class(
                        "text-sm text-foreground-secondary [&_a]:text-primary [&_a]:hover:underline text-balance"
                      )
                      .children(
                        t.t(
                          "Cookies and session recordings help us see what to fix."
                        ),
                        " ",
                        h.a
                          .attr("href", PRIVACY_POLICY_PATH)
                          .children(t.t("Privacy Policy"))
                      )
                  ),
                h.div
                  .class("flex flex-row justify-end gap-2")
                  .children(
                    choice("declined", t.t("No cookies!")),
                    choice("accepted", t.t("Cool"))
                  )
              )
          )
      );
  },
});
