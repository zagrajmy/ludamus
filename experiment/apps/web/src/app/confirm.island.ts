import { Effect, Option, Schema, Stream } from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { ConfirmDialog } from "../client/effect-ui/shell/panel-confirm.js";
import { Locale, translator } from "../ui/i18n.js";
import { hydrator } from "./island.js";

const Pending = Schema.Struct({
  confirmLabel: Schema.String,
  form: Schema.String,
  message: Schema.String,
});

const Message = UiSchema.TaggedEnum({
  Asked: { pending: Pending },
  Cancelled: {},
  Confirmed: {},
  Submitted: {},
});

const pendingOf = (event: MouseEvent) =>
  Option.fromNullishOr(
    event.target instanceof Element
      ? event.target.closest<HTMLElement>("[data-confirm]")
      : null
  ).pipe(
    Option.flatMap((button) =>
      Option.all({
        confirmLabel: Option.fromNullishOr(button.dataset.confirmLabel),
        form: Option.fromNullishOr(button.getAttribute("form")),
        message: Option.fromNullishOr(button.dataset.confirm),
      })
    ),
    Option.map((pending) => Message.Asked({ pending }))
  );

const clicks = Subscription.make("ConfirmClicks", "click", () =>
  Stream.fromEventListener<MouseEvent>(document, "click").pipe(
    Stream.map(pendingOf),
    Stream.filter(Option.isSome),
    Stream.map((asked) => asked.value)
  )
);

const Submit = Command.make(
  "SubmitConfirmed",
  { args: { form: Schema.String } },
  ({ form }) =>
    Effect.sync(() => {
      const element = document.querySelector(`#${form}`);

      if (element instanceof HTMLFormElement) {
        element.requestSubmit();
      }

      return Message.Submitted();
    })
);

export const Confirm = Html.component({
  message: Message,
  model: Schema.Struct({ pending: Schema.NullOr(Pending) }),
  name: "Confirm",
  props: Schema.Struct({ locale: Locale }),
}).make({
  init: () => ({ pending: null }),
  subscriptions: () => [clicks],
  update: {
    Asked: ($, { pending }) => $.evolve({ pending }),
    Cancelled: ($) => $.evolve({ pending: null }),
    Confirmed: ($) =>
      $.model.pending === null
        ? $.model
        : $.evolve({ pending: null }).run(
            Submit.make({ form: $.model.pending.form })
          ),
    Submitted: ($) => $.model,
  },
  view: (h, model) =>
    model.pending === null
      ? h.text("")
      : ConfirmDialog(h, {
          cancel: Message.Cancelled(),
          confirm: Message.Confirmed(),
          pending: { ...model.pending, icon: "exclamation-triangle" },
          t: translator(h.props.locale),
        }),
});

export const ConfirmButton = <M>(
  h: Html.H<M>,
  options: Readonly<{
    class: string;
    confirmLabel: string;
    form: string;
    label: string;
    message: string;
  }>
) =>
  h.button
    .attrs({
      "data-confirm": options.message,
      "data-confirm-label": options.confirmLabel,
      form: options.form,
      type: "button",
    })
    .class(options.class)
    .children(options.label);

export const islands = { Confirm: hydrator(Confirm) };
