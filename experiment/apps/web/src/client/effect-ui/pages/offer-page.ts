import { Effect, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import { translator } from "../../../ui/i18n.js";
import { OfferPageFlags } from "../../offer-page/flags.js";
import { IslandSlot } from "../shell/islands.js";

export const OfferContent = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: OfferPageFlags; t: Translator }>
) => {
  const { flags, t } = options;

  return h.div
    .class("max-w-2xl mx-auto")
    .children(
      h.h1
        .class("text-2xl sm:text-3xl font-bold text-foreground mb-2")
        .children(t.t("Claim your spot")),
      h.p
        .class("text-foreground-secondary mb-6")
        .children(t.t("A seat is waiting for you")),
      h.div
        .class("card mb-4")
        .children(
          h.div
            .class("card-header bg-primary text-white")
            .children(
              h.h2
                .class("font-semibold mb-0")
                .children(flags.offer.sessionTitle)
            ),
          h.div
            .class("card-body")
            .children(
              h.p.children(
                t.t(
                  "A seat is being held for you. Claim it before the deadline below or it will be released."
                )
              ),
              h.p.children(
                h.strong.children(t.t("Claim by:")),
                ` ${flags.deadlineLabel}`
              ),
              IslandSlot(h, "offer-actions")
            )
        )
    );
};

export const OfferMessage = UiSchema.TaggedEnum({
  AskedDecline: {},
  Cancelled: {},
  Claimed: {},
  Confirmed: {},
  Left: {},
});

const { locale, token } = OfferPageFlags.fields;

export const OfferProps = Schema.Struct({ locale, token });

const resolveOfferModule = import("../task/resolve-offer.js");

export const ResolveOffer = Command.make(
  "ResolveOffer",
  {
    args: {
      action: Schema.Literals(["claim", "decline"]),
      locale,
      token,
    },
  },
  ({ action, locale: language, token: offerToken }) =>
    Effect.promise(async () => await resolveOfferModule).pipe(
      Effect.flatMap(({ resolveOffer }) =>
        resolveOffer({
          action,
          token: offerToken,
          translator: translator(language),
        })
      ),
      Effect.as(OfferMessage.Left())
    )
);

const DeclineDialog = <M>(
  h: Html.H<M>,
  options: Readonly<{ cancel: M; confirm: M; t: Translator }>
) =>
  h.dialog
    .attrs({
      "aria-describedby": "decline-offer-description",
      "aria-labelledby": "decline-offer-title",
      role: "alertdialog",
    })
    .class("modal w-[calc(100%-2rem)] max-w-md")
    .modal(true)
    .on("cancel", options.cancel)
    .children(
      h.div
        .class("px-6 py-4")
        .children(
          h.h2
            .id("decline-offer-title")
            .class("text-lg font-semibold text-foreground")
            .children(options.t.t("Decline offer")),
          h.p
            .id("decline-offer-description")
            .class("mt-2 text-sm text-foreground-secondary")
            .children(
              options.t.t("Decline this offer? The held seat will be released.")
            )
        ),
      h.div
        .class("modal-footer-lg flex justify-end gap-2 px-6")
        .children(
          h.button
            .attrs({ autofocus: "", type: "button" })
            .class("btn btn-secondary")
            .on("click", options.cancel)
            .children(options.t.t("Cancel")),
          h.button
            .attr("type", "button")
            .class("btn btn-danger")
            .on("click", options.confirm)
            .children(options.t.t("Decline offer"))
        )
    );

export const OfferActions = Html.component({
  message: OfferMessage,
  model: Schema.Struct({ asking: Schema.Boolean, busy: Schema.Boolean }),
  name: "OfferActions",
  props: OfferProps,
}).make({
  init: () => ({ asking: false, busy: false }),
  update: {
    AskedDecline: ($) => $.evolve({ asking: true }),
    Cancelled: ($) => $.evolve({ asking: false }),
    Claimed: ($) =>
      $.model.busy
        ? $.evolve({})
        : $.evolve({ busy: true }).run(
            ResolveOffer.make({
              action: "claim",
              locale: $.props.locale,
              token: $.props.token,
            })
          ),
    Confirmed: ($) =>
      $.model.busy
        ? $.evolve({ asking: false })
        : $.evolve({ asking: false, busy: true }).run(
            ResolveOffer.make({
              action: "decline",
              locale: $.props.locale,
              token: $.props.token,
            })
          ),
    Left: ($) => $.model,
  },
  view: (h, model) => {
    const t = translator(h.props.locale);

    return h.div.class("flex flex-wrap gap-2").children(
      h.button
        .attr("type", "button")
        .attr("disabled", model.busy ? "" : undefined)
        .class("btn btn-primary px-4 py-2 text-sm")
        .on("click", OfferMessage.Claimed())
        .children(h.span.class("btn-label").children(t.t("Claim my spot"))),
      h.button
        .attrs({ "data-ph-no-capture": "", type: "button" })
        .attr("disabled", model.busy ? "" : undefined)
        .class("btn btn-secondary px-4 py-2 text-sm")
        .on("click", OfferMessage.AskedDecline())
        .children(h.span.class("btn-label").children(t.t("Decline offer"))),
      model.asking &&
        DeclineDialog(h, {
          cancel: OfferMessage.Cancelled(),
          confirm: OfferMessage.Confirmed(),
          t,
        })
    );
  },
});
