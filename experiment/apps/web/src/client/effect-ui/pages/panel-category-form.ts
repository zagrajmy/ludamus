import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import {
  checkOutline,
  cog6ToothOutline,
  plusOutline,
} from "../../../ui/icons.js";
import type { CategoryFormFlags } from "../../panel/cfp/flags.js";
import type { PanelCurrentEvent } from "../../panel/chrome.js";
import { eventPath } from "../../panel/chrome.js";
import { errorsFor } from "../../panel/errors.js";
import { LinkButton } from "../kit/button.js";
import { CsrfField } from "../kit/form.js";
import { Icon } from "../kit/icon.js";
import { Textarea } from "../kit/textarea.js";
import type { PanelPageView } from "./panel-view.js";

const CREATE_FORM = "cfp-create-form";

const EDIT_FORM = "cfp-edit-form";

const labelLook = "block text-sm font-medium text-foreground-secondary mb-1";

const controlLook = (errors: readonly string[]) =>
  `w-full border ${errors.length > 0 ? "border-danger" : "border-border"} rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary`;

const ErrorLine = <M>(h: Html.H<M>, errors: readonly string[]) =>
  errors.length > 0 &&
  h.p.class("mt-1 text-sm text-danger").children(errors[0] ?? "");

const SubmitButton = <M>(
  h: Html.H<M>,
  options: Readonly<{
    form: string;
    icon: typeof plusOutline;
    primary: boolean;
    text: string;
    value?: string;
  }>
) =>
  h.button
    .attrs({
      form: options.form,
      name: options.value === undefined ? undefined : "action",
      type: "submit",
      value: options.value,
    })
    .class(
      `btn ${options.primary ? "btn-primary" : "btn-secondary"} px-4 py-2 text-sm`
    )
    .children(
      Icon(h, options.icon, "w-4 h-4"),
      h.span.class("btn-label").children(options.text)
    );

const Card = <M>(
  h: Html.H<M>,
  options: Readonly<{
    children: View.Children<M, never>;
    first: boolean;
    intro?: string;
    title: string;
  }>
) =>
  h.div
    .class(options.first ? "card" : "card mt-6")
    .children(
      h.div
        .class("card-body")
        .children(
          h.h3
            .class(
              `text-lg font-semibold text-foreground ${options.intro === undefined ? "mb-6" : "mb-2"}`
            )
            .children(options.title),
          options.intro !== undefined &&
            h.p
              .class("text-sm text-foreground-muted mb-6")
              .children(options.intro),
          options.children
        )
    );

const TextField = <M>(
  h: Html.H<M>,
  options: Readonly<{
    errors: readonly string[];
    label: string;
    name: string;
    placeholder?: string;
    type?: string;
    value: string;
  }>
) =>
  h.div.class("min-w-0").children(
    h.label
      .attr("for", `id_${options.name}`)
      .class(labelLook)
      .children(options.label),
    h.input
      .id(`id_${options.name}`)
      .attrs({
        "aria-invalid": options.errors.length > 0 ? "true" : undefined,
        min: options.type === "number" ? "0" : undefined,
        name: options.name,
        placeholder: options.placeholder,
        type: options.type ?? "text",
        value: options.value,
      })
      .class(controlLook(options.errors)),
    ErrorLine(h, options.errors)
  );

const NameField = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: CategoryFormFlags; t: Translator }>
) =>
  TextField(h, {
    errors: errorsFor(options.flags.errors, "name", options.t),
    label: options.t.tc("place", "Name"),
    name: "name",
    placeholder: options.t.t("e.g., RPG Sessions, Workshops, Lectures"),
    value: options.flags.values.name,
  });

const SettingsCards = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: CategoryFormFlags; t: Translator }>
) => {
  const { flags, t } = options;
  const { values } = flags;
  const errors = (name: string) => errorsFor(flags.errors, name, t);
  const descriptionErrors = errors("description");

  return [
    Card(h, {
      children: [
        h.div.class("space-y-6").children(
          NameField(h, options),
          h.div.children(
            h.label
              .attr("for", "id_description")
              .class(labelLook)
              .children(t.t("Description")),
            Textarea(h, values.description)
              .id("id_description")
              .attrs({
                name: "description",
                placeholder: t.t("Describe this category for proposers."),
                rows: "3",
              })
              .class(controlLook(descriptionErrors)),
            ErrorLine(h, descriptionErrors)
          ),
          h.div.class("grid grid-cols-1 md:grid-cols-2 gap-4").children(
            TextField(h, {
              errors: errors("start_time"),
              label: t.t("Submissions open"),
              name: "start_time",
              type: "datetime-local",
              value: values.startTime,
            }),
            TextField(h, {
              errors: errors("end_time"),
              label: t.t("Submissions close"),
              name: "end_time",
              type: "datetime-local",
              value: values.endTime,
            })
          )
        ),
      ],
      first: true,
      title: t.t("Category Details"),
    }),
    Card(h, {
      children: [
        h.div.class("grid grid-cols-1 md:grid-cols-2 gap-4").children(
          h.div.children(
            TextField(h, {
              errors: errors("min_participants_limit"),
              label: t.t("Minimum participants"),
              name: "min_participants_limit",
              type: "number",
              value: values.minParticipantsLimit,
            }),
            h.p
              .class("mt-1 text-sm text-foreground-muted")
              .children(t.t("0 = no minimum"))
          ),
          h.div.children(
            TextField(h, {
              errors: errors("max_participants_limit"),
              label: t.t("Maximum participants"),
              name: "max_participants_limit",
              type: "number",
              value: values.maxParticipantsLimit,
            }),
            h.p
              .class("mt-1 text-sm text-foreground-muted")
              .children(t.t("0 = no limit"))
          )
        ),
        ErrorLine(h, errors("")),
      ],
      first: false,
      intro: t.t(
        "Bounds on what a proposal submitted through the call for proposals may ask for. Your own forms in this panel are not limited by them."
      ),
      title: t.t("Participant Limits"),
    }),
    Card(h, {
      children: [
        h.label.class("inline-flex items-center gap-2 text-sm").children(
          h.input
            .id("asks-availability")
            .attrs({
              name: "asks_availability",
              type: "checkbox",
              value: "on",
            })
            .checked(values.asksAvailability),
          t.t("Ask when they could host")
        ),
      ],
      first: false,
      intro: t.t(
        "Ask proposers when they could run this. Where the event has availability windows, they pick from those; otherwise they pick parts of a day (a morning, an evening, and so on) taken from the event's own dates, so there is nothing else to set up."
      ),
      title: t.t("Availability"),
    }),
  ];
};

export const categoryFormView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: CategoryFormFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, flags, t } = options;
  const formId = flags.editing ? EDIT_FORM : CREATE_FORM;
  const cancel = eventPath(event.slug, "cfp/");

  const actions = flags.editing
    ? [
        SubmitButton(h, {
          form: formId,
          icon: checkOutline,
          primary: true,
          text: t.t("Save"),
        }),
      ]
    : [
        SubmitButton(h, {
          form: formId,
          icon: plusOutline,
          primary: false,
          text: t.t("Create"),
          value: "create",
        }),
        SubmitButton(h, {
          form: formId,
          icon: cog6ToothOutline,
          primary: true,
          text: t.t("Add and configure"),
          value: "create_and_configure",
        }),
      ];

  return {
    content: [
      h.div.class("panel-bleed").children(
        h.form
          .id(formId)
          .attrs({ action: flags.action, method: "post" })
          .class("max-w-2xl")
          .children(
            CsrfField(h, flags.csrfToken),
            ...(flags.editing
              ? SettingsCards(h, { flags, t })
              : [
                  Card(h, {
                    children: [
                      h.div
                        .class("space-y-6")
                        .children(NameField(h, { flags, t })),
                    ],
                    first: true,
                    title: t.t("Category Details"),
                  }),
                ])
          )
      ),
    ],
    header: {
      actions: h.div.class("flex items-center space-x-3").children(
        LinkButton(h, {
          href: cancel,
          text: t.t("Cancel"),
          variant: "secondary",
        }),
        ...actions
      ),
      subtitle: [`${event.name} · ${t.t("Session configuration")}`],
      title: flags.editing ? t.t("Configure Category") : t.t("New Category"),
    },
  };
};
