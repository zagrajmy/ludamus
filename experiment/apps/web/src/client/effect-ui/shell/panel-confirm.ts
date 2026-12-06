import { Effect, Option, Schema, Stream } from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import { Locale, translator } from "../../../ui/i18n.js";
import {
  bellAlertOutline,
  exclamationTriangleOutline,
} from "../../../ui/icons.js";
import { watchForLeaving } from "../../panel/leaving.js";
import { Icon } from "../kit/icon.js";
import { PanelActionRequest } from "../panel/action-request.js";

const ConfirmIconName = Schema.Literals(["bell-alert", "exclamation-triangle"]);

const Pending = Schema.Struct({
  confirmLabel: Schema.String,
  icon: ConfirmIconName,
  message: Schema.String,
  request: PanelActionRequest,
});

export const PanelConfirmMessage = UiSchema.TaggedEnum({
  Cancelled: {},
  Confirmed: {},
  LeftPage: {},
  Requested: { pending: Pending },
  Ran: { request: PanelActionRequest },
});

const runActionModule = import("../panel/run-action.js");

export const RunPanelAction = Command.make(
  "RunPanelAction",
  { args: { locale: Locale, request: PanelActionRequest } },
  ({ locale, request }) =>
    Effect.promise(async () => await runActionModule).pipe(
      Effect.flatMap(({ runPanelAction }) =>
        runPanelAction({ request, translator: translator(locale) })
      ),
      Effect.as(PanelConfirmMessage.LeftPage())
    )
);

export const PanelConfirmProps = Schema.Struct({ locale: Locale });

const decodeRequest = Schema.decodeUnknownOption(PanelActionRequest);

const requestOf = (button: HTMLElement, kind: string | undefined) =>
  decodeRequest({
    eventSlug: button.dataset.eventSlug,
    kind,
    next: button.dataset.next,
    status: button.dataset.status ?? null,
    target: button.dataset.target,
  });

const pendingOf = (button: HTMLElement) =>
  Option.all({
    confirmLabel: Option.fromNullishOr(button.dataset.confirmLabel),
    icon: Option.some(
      button.dataset.confirmIcon === "bell-alert"
        ? ("bell-alert" as const)
        : ("exclamation-triangle" as const)
    ),
    message: Option.fromNullishOr(button.dataset.confirmMessage),
    request: requestOf(button, button.dataset.panelConfirm),
  });

const buttonFor = (event: MouseEvent, attribute: string) =>
  event.target instanceof Element
    ? Option.fromNullishOr(event.target.closest(`[${attribute}]`)).pipe(
        Option.filter(
          (element): element is HTMLElement => element instanceof HTMLElement
        )
      )
    : Option.none<HTMLElement>();

const messageFor = (event: MouseEvent) =>
  buttonFor(event, "data-panel-confirm").pipe(
    Option.flatMap(pendingOf),
    Option.map((pending) => PanelConfirmMessage.Requested({ pending })),
    Option.orElse(() =>
      buttonFor(event, "data-panel-run").pipe(
        Option.flatMap((button) => requestOf(button, button.dataset.panelRun)),
        Option.map((request) => PanelConfirmMessage.Ran({ request }))
      )
    )
  );

// SAFETY: the action module loads lazily, so a navigation can start before
// the action runs; the unload watch has to be in place before any click.
const confirmClicks = Subscription.make("PanelConfirmClicks", "click", () =>
  Stream.fromEffect(watchForLeaving).pipe(
    Stream.flatMap(() =>
      Stream.fromEventListener<MouseEvent>(document, "click")
    ),
    Stream.map(messageFor),
    Stream.filter(Option.isSome),
    Stream.map((message) => message.value)
  )
);

const ConfirmDialog = <M>(
  h: Html.H<M>,
  options: Readonly<{
    cancel: M;
    confirm: M;
    pending: typeof Pending.Type;
    t: Translator;
  }>
) =>
  h.dialog
    .attrs({
      "aria-describedby": "confirm-dialog-description",
      "aria-labelledby": "confirm-dialog-title",
      role: "alertdialog",
    })
    .class("modal w-[calc(100%-2rem)] max-w-md")
    .modal(true)
    .on("cancel", options.cancel)
    .children(
      h.div.class("flex items-start gap-3 px-6 py-4").children(
        h.span
          .class("mt-0.5 flex-shrink-0 text-danger")
          .attr("data-confirm-icon-slot", "")
          .children(
            options.pending.icon === "bell-alert"
              ? h.span
                  .attr("data-confirm-icon", "bell-alert")
                  .children(Icon(h, bellAlertOutline, "w-6 h-6"))
              : h.span
                  .attr("data-confirm-icon", "exclamation-triangle")
                  .children(Icon(h, exclamationTriangleOutline, "w-6 h-6"))
          ),
        h.div.children(
          h.h3
            .id("confirm-dialog-title")
            .class("font-semibold text-foreground")
            .children(options.t.t("Please confirm")),
          h.p
            .id("confirm-dialog-description")
            .class(
              "mt-1 text-sm text-foreground-secondary whitespace-pre-line text-pretty"
            )
            .children(options.pending.message)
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
            .children(options.pending.confirmLabel)
        )
    );

export const PanelConfirm = Html.component({
  message: PanelConfirmMessage,
  model: Schema.Struct({ pending: Schema.NullOr(Pending) }),
  name: "PanelConfirm",
  props: PanelConfirmProps,
}).make({
  init: () => ({ pending: null }),
  subscriptions: () => [confirmClicks],
  update: {
    Cancelled: ($) => $.evolve({ pending: null }),
    Confirmed: ($) => {
      const { pending } = $.model;

      return pending === null
        ? $.evolve({})
        : $.evolve({ pending: null }).run(
            RunPanelAction.make({
              locale: $.props.locale,
              request: pending.request,
            })
          );
    },
    LeftPage: ($) => $.model,
    Ran: ($, { request }) =>
      $.run(RunPanelAction.make({ locale: $.props.locale, request })),
    Requested: ($, { pending }) => $.evolve({ pending }),
  },
  view: (h, model) =>
    model.pending === null
      ? h.text("")
      : ConfirmDialog(h, {
          cancel: PanelConfirmMessage.Cancelled(),
          confirm: PanelConfirmMessage.Confirmed(),
          pending: model.pending,
          t: translator(h.props.locale),
        }),
});
