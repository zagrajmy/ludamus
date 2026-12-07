import { errorsOf, valuesOf } from "@zagrajmy/core/op";
import type { Field, Fields, Message, Operation } from "@zagrajmy/core/op";
import type { FormError } from "@zagrajmy/core/panel/form-error";
import { Effect, Predicate } from "effect";

import { LinkButton } from "../client/effect-ui/kit/button.js";
import {
  checkboxLook,
  CsrfField,
  inputLook,
  labelLook,
  selectLook,
} from "../client/effect-ui/kit/form.js";
import { Textarea } from "../client/effect-ui/kit/textarea.js";
import type { PanelNav } from "../client/panel/chrome.js";
import type { FlashNote } from "../server/flash.js";
import type { Translator } from "../ui/i18n.js";
import { redirect } from "./page.js";
import type { H, Params, Reply, Route } from "./page.js";
import { panelPage, panelRoute } from "./panel.js";
import type { PanelContext, PanelServices } from "./panel.js";

export type Choice = Readonly<{ label: string; value: string }>;

export type Loaded = Readonly<{
  _tag: "Loaded";
  choices?: Readonly<Record<string, readonly Choice[]>>;
  initial?: FormData;
  subtitle?: string;
}>;

export const loaded = (options: Omit<Loaded, "_tag"> = {}): Loaded => ({
  _tag: "Loaded",
  ...options,
});

type Shown<F extends Fields> = {
  [K in keyof F & string]: F[K] extends Readonly<{ label: string }> ? K : never;
}[keyof F & string];

type PanelPath = `/panel/event/:slug/${string}`;

const domId = (name: string) =>
  `id_${name.replace(/Id$/u, "").replaceAll(/[A-Z]/gu, (upper) => `_${upper.toLowerCase()}`)}`;

const say = (t: Translator, message: Message) =>
  t.t(message.msgid, message.vars);

const note = (t: Translator, level: FlashNote["level"], message: Message) => ({
  level,
  text: say(t, message),
});

const Control = (
  h: H,
  options: Readonly<{
    choices: readonly Choice[];
    field: Exclude<Field, Readonly<{ kind: "optionalId" }>>;
    form: FormData;
    invalid: boolean;
    label: string;
    name: string;
    t: Translator;
  }>
) => {
  const { field, form, name } = options;
  const got = form.get(name);
  const value = Predicate.isString(got) ? got : "";
  const id = domId(name);
  const invalid = options.invalid ? "true" : undefined;

  switch (field.kind) {
    case "text":
    case "integer": {
      return h.input
        .id(id)
        .attrs({
          "aria-invalid": invalid,
          min: field.kind === "integer" ? String(field.min) : undefined,
          name,
          placeholder:
            field.kind === "text" && field.placeholder !== undefined
              ? options.t.t(field.placeholder)
              : undefined,
          required:
            field.kind === "text" && field.required !== undefined
              ? ""
              : undefined,
          type: field.kind === "text" ? "text" : "number",
          value,
        })
        .class(inputLook);
    }

    case "textarea": {
      return Textarea(h, value)
        .id(id)
        .attrs({ "aria-invalid": invalid, name, rows: String(field.rows) })
        .class(`${inputLook} leading-relaxed`);
    }

    case "select":
    case "choice": {
      return h.select
        .id(id)
        .attrs({ "aria-invalid": invalid, name, required: "" })
        .class(selectLook)
        .children(
          options.choices.map((choice) =>
            h.option
              .attr("value", choice.value)
              .selected(choice.value === value)
              .children(choice.label)
          )
        );
    }

    case "checkbox": {
      return h.label.class("flex items-center gap-2 cursor-pointer").children(
        h.input
          .id(id)
          .attrs({ checked: form.has(name) ? "" : undefined, name })
          .attr("type", "checkbox")
          .class(checkboxLook),
        h.span
          .class("text-sm font-medium text-foreground")
          .children(options.t.t(options.label))
      );
    }

    case "checkboxes": {
      const picked = new Set(form.getAll(name).map(String));

      return h.div
        .id(id)
        .class("border border-border rounded-lg p-3 max-h-48 overflow-y-auto")
        .children(
          options.choices.map((choice) =>
            h.label
              .class("flex items-center gap-2 py-1 cursor-pointer")
              .children(
                h.input
                  .attrs({
                    checked: picked.has(choice.value) ? "" : undefined,
                    name,
                    type: "checkbox",
                    value: choice.value,
                  })
                  .class(checkboxLook),
                h.span.class("text-sm text-foreground").children(choice.label)
              )
          )
        );
    }

    default: {
      return field satisfies never;
    }
  }
};

export const formPage = <F extends Fields>(
  panel: PanelContext,
  options: Readonly<{
    cancel: string;
    errors: readonly FormError[];
    form: FormData;
    loaded: Loaded;
    op: Operation<F>;
    show: readonly Shown<F>[];
    submit: string;
    title: string;
  }>
) => {
  const t = panel.context.translator;
  const title = t.t(options.title);

  const messagesFor = (name: string) =>
    options.errors.flatMap((entry) =>
      entry.field === name ? [t.t(entry.msgid, entry.vars)] : []
    );

  return panelPage(panel, title, (h) => ({
    content: [
      h.div.class("panel-bleed").children(
        h.div.class("card card-body max-w-xl").children(
          h.form
            .attr("method", "post")
            .class("space-y-4")
            .children(
              CsrfField(h, panel.csrfToken),
              messagesFor("").map((error) =>
                h.div.class("alert alert-danger text-sm mb-4").children(error)
              ),
              options.show.map((name) => {
                const field = options.op.fields[name];
                const errors = messagesFor(name);

                if (
                  field === undefined ||
                  field.kind === "optionalId" ||
                  field.label === undefined
                ) {
                  return null;
                }

                return h.div.class("flex flex-col gap-y-0.5").children(
                  field.kind !== "checkbox" &&
                    h.label
                      .attr("for", domId(name))
                      .class(`${labelLook} mb-1`)
                      .children(t.t(field.label)),
                  Control(h, {
                    label: field.label,
                    choices: options.loaded.choices?.[name] ?? [],
                    field,
                    form: options.form,
                    invalid: errors.length > 0,
                    name,
                    t,
                  }),
                  errors.length === 0 &&
                    field.help !== undefined &&
                    h.p
                      .class("text-xs mt-1 text-foreground-muted")
                      .children(t.t(field.help)),
                  errors.map((error) =>
                    h.p.class("text-xs mt-1 text-danger").children(error)
                  )
                );
              }),
              h.div
                .class("flex justify-end gap-2 border-t border-border pt-4")
                .children(
                  LinkButton(h, {
                    href: options.cancel,
                    text: t.t("Cancel"),
                    variant: "secondary",
                  }),
                  h.button
                    .attr("type", "submit")
                    .class("btn btn-primary px-4 py-2 text-sm")
                    .children(
                      h.span.class("btn-label").children(t.t(options.submit))
                    )
                )
            )
        )
      ),
    ],
    header: {
      subtitle: [options.loaded.subtitle ?? panel.event.name],
      title,
    },
  }));
};

export const formRoutes = <F extends Fields, const Path extends PanelPath, E>(
  spec: Readonly<{
    cancel: (panel: PanelContext) => string;
    keys?: (params: Params<Path>) => Readonly<Record<string, string>>;
    load?: (
      panel: PanelContext,
      params: Params<Path>
    ) => Effect.Effect<Loaded | Reply, E, PanelServices>;
    nav: PanelNav;
    op: Operation<F>;
    path: Path;
    show: readonly Shown<F>[];
    submit: string;
    title: string;
  }>
): readonly Route[] => {
  const load = (panel: PanelContext, params: Params<Path>) =>
    spec.load === undefined
      ? Effect.succeed<Loaded | Reply>(loaded())
      : spec.load(panel, params);

  const page = (
    panel: PanelContext,
    found: Loaded,
    form: FormData,
    errors: readonly FormError[]
  ) =>
    formPage(panel, {
      ...spec,
      cancel: spec.cancel(panel),
      errors,
      form,
      loaded: found,
    });

  return [
    panelRoute({
      method: "GET",
      nav: spec.nav,
      path: spec.path,
      respond: (panel, params) =>
        Effect.map(load(panel, params), (found) =>
          found._tag === "Loaded"
            ? page(panel, found, found.initial ?? new FormData(), [])
            : found
        ),
    }),
    panelRoute({
      method: "POST",
      nav: spec.nav,
      path: spec.path,
      respond: (panel, params, form) =>
        Effect.gen(function* submit() {
          const found = yield* load(panel, params);

          if (found._tag !== "Loaded") {
            return found;
          }

          for (const name of Object.keys(spec.op.fields)) {
            if (!spec.show.some((shown) => shown === name)) {
              form.delete(name);
            }
          }

          for (const [name, value] of Object.entries(
            spec.keys?.(params) ?? {}
          )) {
            form.set(name, value);
          }

          const outcome = yield* spec.op.execute(panel.event.slug, form);
          const t = panel.context.translator;

          switch (outcome._tag) {
            case "done": {
              return redirect(outcome.to, [
                note(t, "success", outcome.message),
              ]);
            }

            case "invalid":
            case "refused": {
              return page(panel, found, form, errorsOf(outcome));
            }

            case "notFound": {
              return redirect(spec.cancel(panel), [
                note(t, "error", outcome.what),
              ]);
            }

            default: {
              return outcome satisfies never;
            }
          }
        }),
    }),
  ];
};

export const actionRoute = <F extends Fields, const Path extends PanelPath>(
  spec: Readonly<{
    back: (panel: PanelContext) => string;
    keys: (params: Params<Path>) => Readonly<Record<string, string>>;
    nav: PanelNav;
    op: Operation<F>;
    path: Path;
  }>
) =>
  panelRoute({
    method: "POST",
    nav: spec.nav,
    path: spec.path,
    respond: (panel, params) =>
      Effect.map(
        spec.op.execute(panel.event.slug, valuesOf(spec.keys(params))),
        (outcome) => {
          const t = panel.context.translator;
          const back = spec.back(panel);

          switch (outcome._tag) {
            case "done": {
              return redirect(outcome.to, [
                note(t, "success", outcome.message),
              ]);
            }

            case "invalid":
            case "refused": {
              return redirect(
                back,
                errorsOf(outcome).map((error) => note(t, "error", error))
              );
            }

            case "notFound": {
              return redirect(back, [note(t, "error", outcome.what)]);
            }

            default: {
              return outcome satisfies never;
            }
          }
        }
      ),
  });
