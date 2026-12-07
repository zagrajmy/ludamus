import { FormError } from "@zagrajmy/core/panel/form-error";
import { Effect, Option, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import { Locale, translator } from "../../../ui/i18n.js";
import {
  arrowUturnLeftOutline,
  checkOutline,
  pencilSquareOutline,
  plusOutline,
} from "../../../ui/icons.js";
import type { PanelCurrentEvent } from "../../panel/chrome.js";
import { eventPath } from "../../panel/chrome.js";
import type {
  FacilitatorBinFlags,
  FacilitatorDetailFlags,
} from "../../panel/facilitators/flags.js";
import {
  FacilitatorFormFlags,
  FacilitatorFormValues,
} from "../../panel/facilitators/flags.js";
import {
  accreditationChoices,
  accreditationLabel,
  facilitatorTabs,
} from "../../panel/facilitators/labels.js";
import { LinkButton } from "../kit/button.js";
import { Icon } from "../kit/icon.js";
import { RunButton } from "../kit/panel.js";
import { StatusBadge } from "../kit/session-status.js";
import { TabShell } from "../kit/tabs.js";
import { Textarea } from "../kit/textarea.js";
import { IslandSlot } from "../shell/islands.js";
import { panelCrumbs } from "../shell/panel-frame.js";
import type { PanelPageView } from "./panel-view.js";

const dash = <M>(h: Html.H<M>) =>
  h.span.class("text-foreground-muted").children("—");

const DetailItem = <M>(
  h: Html.H<M>,
  options: Readonly<{
    hint?: string;
    term: string;
    value: View.Children<M, never>;
    valueClass?: string;
  }>
) =>
  h.div.children(
    h.dt.class("text-xs text-foreground-muted").children(options.term),
    h.dd.class(options.valueClass ?? "text-foreground").children(options.value),
    options.hint !== undefined &&
      h.p.class("mt-1 text-xs text-foreground-muted").children(options.hint)
  );

const th = <M>(h: Html.H<M>, text: string, align: "left" | "right") =>
  h.th
    .key(text)
    .attr("scope", "col")
    .class(
      `px-6 py-3 text-${align} text-xs font-medium text-foreground-muted uppercase tracking-wider`
    )
    .children(text);

const BinRowView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    listPath: string;
    row: FacilitatorBinFlags["rows"][number];
    t: Translator;
  }>
) => {
  const { event, listPath, row, t } = options;

  return h.tr
    .key(row.slug)
    .class("hover:bg-bg-tertiary")
    .children(
      h.td
        .class(
          "px-6 py-4 whitespace-nowrap text-sm font-medium text-foreground"
        )
        .children(
          h.a
            .attrs({
              "data-row-action": "",
              href: eventPath(event.slug, `facilitators/${row.slug}/`),
            })
            .class("text-primary hover:text-primary/80")
            .children(row.displayName)
        ),
      h.td
        .class("px-6 py-4 whitespace-nowrap text-sm text-foreground-muted")
        .children(row.deletedLabel),
      h.td
        .class("px-6 py-4 whitespace-nowrap text-right text-sm font-medium")
        .children(
          RunButton(h, {
            class: "btn btn-secondary text-sm",
            eventSlug: event.slug,
            kind: "restore-facilitator",
            label: t.t("Restore"),
            next: listPath,
            target: row.slug,
          })
        )
    );
};

export const facilitatorBinView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: FacilitatorBinFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, flags, t } = options;

  const body: View.Children<M, never> =
    flags.rows.length === 0
      ? [
          h.div
            .class("card p-8 text-center")
            .children(
              h.p
                .class("text-foreground-muted")
                .children(
                  t.t("The bin is empty. Deleted facilitators land here.")
                )
            ),
        ]
      : [
          h.p
            .class("text-sm text-foreground-muted mb-4")
            .children(
              t.t(
                "Deleted facilitators are off the program. Restore one to bring their byline back."
              )
            ),
          h.div.class("card overflow-hidden").children(
            h.div.class("overflow-x-auto").children(
              h.table.class("min-w-full divide-y divide-border").children(
                h.thead
                  .class("bg-bg-tertiary")
                  .children(
                    h.tr.children(
                      th(h, t.t("Name"), "left"),
                      th(h, t.t("Deleted"), "left"),
                      th(h, t.t("Actions"), "right")
                    )
                  ),
                h.tbody.class("divide-y divide-border").children(
                  flags.rows.map((row) =>
                    BinRowView(h, {
                      event,
                      listPath: flags.listPath,
                      row,
                      t,
                    })
                  )
                )
              )
            )
          ),
        ];

  return {
    content: [
      TabShell(h, {
        body,
        tabs: facilitatorTabs(event.slug, t).map((tab) => ({
          ...tab,
          active: tab.key === "bin",
        })),
      }),
      IslandSlot(h, "panel-confirm"),
    ],
    header: {
      subtitle: [`${event.name} · ${t.t("Bin")}`],
      title: t.t("Facilitators"),
    },
  };
};

const SessionRow = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    session: FacilitatorDetailFlags["sessions"][number];
    t: Translator;
  }>
) => {
  const { event, session, t } = options;

  return h.li
    .key(String(session.id))
    .class("flex items-center justify-between gap-3 text-sm")
    .children(
      h.a
        .attrs({
          href: eventPath(event.slug, `proposals/${session.id}/`),
          title: session.title,
        })
        .class("text-primary hover:underline truncate")
        .children(session.title),
      h.span.class("flex items-center gap-2 shrink-0").children(
        session.isDeleted &&
          h.span
            .class(
              "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-danger-bg text-danger-text"
            )
            .children(t.t("Deleted")),
        StatusBadge(h, {
          isScheduled: session.isScheduled,
          status: session.status,
          t,
        })
      )
    );
};

const DeletedBanner = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: FacilitatorDetailFlags;
    t: Translator;
  }>
) => {
  const { event, flags, t } = options;

  return h.div
    .class(
      "mb-6 flex flex-wrap items-center gap-3 rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm"
    )
    .children(
      h.span
        .class("text-danger")
        .children(
          t.t(
            "This facilitator is deleted — they show up nowhere in the program."
          )
        ),
      h.form
        .attrs({
          action: eventPath(
            event.slug,
            `facilitators/${flags.slug}/do/restore`
          ),
          method: "post",
        })
        .children(
          h.input.attrs({
            name: "next",
            type: "hidden",
            value: eventPath(event.slug, `facilitators/${flags.slug}/`),
          }),
          h.button
            .attr("type", "submit")
            .class("btn btn-secondary px-4 py-2 text-sm")
            .children(
              Icon(h, arrowUturnLeftOutline, "w-4 h-4"),
              h.span.class("btn-label").children(t.t("Restore"))
            )
        )
    );
};

const DetailsCard = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: FacilitatorDetailFlags; t: Translator }>
) => {
  const { flags, t } = options;

  return h.div.class("card mb-6").children(
    h.div.class("card-body").children(
      h.h3
        .class("text-sm font-medium text-foreground-muted mb-4")
        .children(t.t("Facilitator Details")),
      h.dl.class("space-y-3").children(
        DetailItem(h, {
          hint: t.t(
            "Cached name from the submission wizard. The canonical byline is the proposal's presenter name."
          ),
          term: t.t("Display Name"),
          value: [flags.displayName],
        }),
        DetailItem(h, {
          term: t.t("Accreditation type"),
          value: [accreditationLabel(flags.accreditationType, t)],
        }),
        flags.isCollective &&
          DetailItem(h, {
            hint: t.t(
              "The timetable does not report overlapping program points of this facilitator as a clash."
            ),
            term: t.t("Runs program points in parallel"),
            value: [t.t("Yes")],
          }),
        DetailItem(h, {
          term: t.t("Linked User"),
          value: [flags.linkedUser === "" ? dash(h) : flags.linkedUser],
        }),
        DetailItem(h, { term: t.t("Guild"), value: [dash(h)] }),
        DetailItem(h, {
          hint: t.t(
            "The organizer handling this facilitator. Take them on from the facilitator list."
          ),
          term: t.t("Organizer"),
          value: [flags.organizerName === "" ? dash(h) : flags.organizerName],
        }),
        DetailItem(h, {
          term: t.t("Slug"),
          value: [flags.slug],
          valueClass: "font-mono text-sm text-foreground-muted select-all",
        }),
        flags.internalComment !== "" &&
          DetailItem(h, {
            hint: t.t("Visible to organizers only."),
            term: t.t("Internal comment"),
            value: [flags.internalComment],
            valueClass: "text-foreground whitespace-pre-line break-words",
          })
      )
    )
  );
};

const SessionsCard = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: FacilitatorDetailFlags;
    t: Translator;
  }>
) => {
  const { event, flags, t } = options;

  return h.div
    .class("card mb-6")
    .children(
      h.div
        .class("card-body")
        .children(
          h.h3
            .class("text-sm font-medium text-foreground-muted mb-4")
            .children(t.t("Sessions")),
          flags.sessions.length === 0
            ? h.p
                .class("text-sm text-foreground-muted")
                .children(t.t("No sessions attached."))
            : h.ul
                .class("space-y-2")
                .children(
                  flags.sessions.map((session) =>
                    SessionRow(h, { event, session, t })
                  )
                )
        )
    );
};

export const facilitatorDetailView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: FacilitatorDetailFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, flags, t } = options;

  return {
    content: [
      TabShell(h, {
        body: [
          flags.isDeleted && DeletedBanner(h, { event, flags, t }),
          DetailsCard(h, { flags, t }),
          SessionsCard(h, { event, flags, t }),
        ],
        tabs: [
          {
            active: true,
            href: eventPath(event.slug, `facilitators/${flags.slug}/`),
            key: "details",
            label: t.t("Details"),
          },
          {
            active: false,
            href: eventPath(event.slug, `facilitators/${flags.slug}/history/`),
            key: "history",
            label: t.t("Change history"),
          },
        ],
      }),
      IslandSlot(h, "panel-confirm"),
    ],
    header: {
      actions: !flags.isDeleted && [
        LinkButton(h, {
          href: eventPath(event.slug, `facilitators/${flags.slug}/edit/`),
          icon: pencilSquareOutline,
          text: t.t("Edit"),
        }),
      ],
      subtitle: panelCrumbs(h, {
        backHref: eventPath(event.slug, "facilitators/"),
        backLabel: t.t("Facilitators"),
        eventName: event.name,
        eventSlug: event.slug,
      }),
      title: flags.displayName,
    },
  };
};

const formId = (isEdit: boolean) =>
  isEdit ? "facilitator-edit-form" : "facilitator-create-form";

export const facilitatorFormView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: FacilitatorFormFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, flags, t } = options;
  const isEdit = Option.isSome(flags.facilitatorSlug);

  return {
    content: [
      h.div.class("panel-bleed").children(IslandSlot(h, "facilitator-form")),
    ],
    header: {
      actions: h.div.class("flex items-center space-x-3").children(
        LinkButton(h, {
          href: Option.match(flags.facilitatorSlug, {
            onNone: () => eventPath(event.slug, "facilitators/"),
            onSome: (slug) => eventPath(event.slug, `facilitators/${slug}/`),
          }),
          text: t.t("Cancel"),
          variant: "secondary",
        }),
        h.button
          .attrs({ form: formId(isEdit), type: "submit" })
          .class("btn btn-primary px-4 py-2 text-sm")
          .children(
            Icon(h, isEdit ? checkOutline : plusOutline, "w-4 h-4"),
            h.span
              .class("btn-label")
              .children(isEdit ? t.t("Save") : t.t("Create Facilitator"))
          )
      ),
      subtitle: [`${event.name} · ${t.t("Facilitators")}`],
      title: isEdit ? flags.savedName : t.t("New Facilitator"),
    },
  };
};

const checkboxLook =
  "w-4 h-4 rounded border-border text-primary focus:ring-primary";

const inputLook =
  "w-full border border-border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary";

const labelLook = "block text-sm font-medium text-foreground-secondary mb-1";

const CheckboxRow = <M>(
  h: Html.H<M>,
  options: Readonly<{
    checked: boolean;
    help: string;
    id: string;
    label: string;
    name: string;
  }>
) =>
  h.div.class("flex flex-col gap-y-0.5 not-last:mb-4").children(
    h.label
      .class("inline-flex items-center cursor-pointer select-none")
      .children(
        h.input
          .id(options.id)
          .attrs({
            "aria-describedby": `${options.id}_helptext`,
            name: options.name,
            type: "checkbox",
          })
          .attr("checked", options.checked ? "" : undefined)
          .class(checkboxLook),
        h.span.class("ml-2 text-sm text-foreground").children(options.label)
      ),
    h.p
      .id(`${options.id}_helptext`)
      .class("text-xs text-foreground-muted")
      .children(options.help)
  );

const AccreditationField = <M>(
  h: Html.H<M>,
  options: Readonly<{ selected: string; t: Translator }>
) =>
  h.div.children(
    h.label
      .attr("for", "id_accreditation_type")
      .class(labelLook)
      .children(options.t.t("Accreditation type")),
    h.select
      .id("id_accreditation_type")
      .attr("name", "accreditation_type")
      .class(inputLook)
      .children(
        accreditationChoices(options.t).map((choice) =>
          h.option
            .key(choice.value)
            .attrs({ value: choice.value })
            .attr(
              "selected",
              choice.value === options.selected ? "" : undefined
            )
            .children(choice.label)
        )
      )
  );

const CollectiveRow = <M>(
  h: Html.H<M>,
  options: Readonly<{ checked: boolean; t: Translator }>
) =>
  CheckboxRow(h, {
    checked: options.checked,
    help: options.t.t(
      "For a guild or the organizer crew — the timetable stops reporting this facilitator's overlapping program points as a clash."
    ),
    id: "id_is_collective",
    label: options.t.t("Runs program points in parallel"),
    name: "is_collective",
  });

const CommentField = <M>(
  h: Html.H<M>,
  options: Readonly<{ t: Translator; value: string }>
) =>
  h.div.children(
    h.label
      .attr("for", "id_internal_comment")
      .class(labelLook)
      .children(options.t.t("Internal comment")),
    Textarea(h, options.value)
      .id("id_internal_comment")
      .attrs({
        "aria-describedby": "id_internal_comment_helptext",
        name: "internal_comment",
        rows: "3",
      })
      .class(inputLook),
    h.p
      .id("id_internal_comment_helptext")
      .class("mt-1 text-xs text-foreground-muted")
      .children(options.t.t("Visible to organizers only."))
  );

const NameField = <M>(
  h: Html.H<M>,
  options: Readonly<{ t: Translator; value: string }>
) =>
  h.div.children(
    h.label
      .attr("for", "id_display_name")
      .class(labelLook)
      .children(options.t.t("Display Name")),
    h.input
      .id("id_display_name")
      .attrs({
        name: "display_name",
        placeholder: options.t.t("e.g., Jan Kowalski"),
        type: "text",
        value: options.value,
      })
      .class(inputLook)
  );

const EditFields = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: FacilitatorFormFlags; t: Translator }>
) => [
  AccreditationField(h, {
    selected: options.flags.values.accreditationType,
    t: options.t,
  }),
  CollectiveRow(h, {
    checked: options.flags.values.isCollective,
    t: options.t,
  }),
  CommentField(h, {
    t: options.t,
    value: options.flags.values.internalComment,
  }),
];

const CreateFields = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: FacilitatorFormFlags; t: Translator }>
) => {
  const { flags, t } = options;

  return [
    NameField(h, { t, value: flags.values.displayName }),
    AccreditationField(h, { selected: flags.values.accreditationType, t }),
    CollectiveRow(h, { checked: flags.values.isCollective, t }),
    CheckboxRow(h, {
      checked: flags.values.assignMe,
      help: t.t("You handle this facilitator until you step down."),
      id: "id_assign_me",
      label: t.t("Assign me as organizer"),
      name: "assign_me",
    }),
  ];
};

const FormShell = <M>(
  h: Html.H<M>,
  options: Readonly<{
    errors: readonly FormError[];
    flags: FacilitatorFormFlags;
    onSubmit: (
      payload: Readonly<{
        entries: readonly (readonly [string, string])[];
      }>
    ) => M;
    t: Translator;
  }>
) => {
  const { errors, flags, t } = options;
  const isEdit = Option.isSome(flags.facilitatorSlug);

  const alerts = errors.map((error) =>
    h.div
      .key(`${error.field}-${error.msgid}`)
      .class("alert alert-danger text-sm mb-4")
      .children(t.t(error.msgid, error.vars))
  );

  const form = h.form
    .attr("method", "post")
    .id(formId(isEdit))
    .class(isEdit ? "space-y-6" : "max-w-2xl")
    .on("submit", options.onSubmit);

  if (!isEdit) {
    return form.children(
      alerts,
      h.div
        .class("card")
        .children(
          h.div
            .class("card-body")
            .children(
              h.h3
                .class("text-lg font-semibold text-foreground mb-6")
                .children(t.t("Facilitator Details")),
              h.div.class("space-y-6").children(CreateFields(h, { flags, t }))
            )
        )
    );
  }

  return h.div.class("card max-w-2xl").children(
    h.div.class("card-body").children(
      h.h3
        .class("text-lg font-semibold text-foreground mb-6")
        .children(t.t("Facilitator Details")),
      h.div.class("space-y-6").children(
        DetailItem(h, {
          hint: t.t(
            "Cached name from the submission wizard — edit the proposal's presenter name to change the byline."
          ),
          term: t.t("Display Name"),
          value: [flags.savedName],
        }),
        DetailItem(h, {
          hint: t.t(
            "The organizer handling this facilitator. Take them on from the facilitator list."
          ),
          term: t.t("Organizer"),
          value: [flags.organizerName === "" ? dash(h) : flags.organizerName],
        }),
        form.children(alerts, EditFields(h, { flags, t }))
      )
    )
  );
};

export const FacilitatorFormMessage = UiSchema.TaggedEnum({
  Failed: { errors: Schema.Array(FormError) },
  Finished: {},
  Submitted: {
    entries: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
  },
});

export const FacilitatorFormProps = Schema.Struct({
  ...FacilitatorFormFlags.fields,
  locale: Locale,
});

const saveFacilitatorModule = import("../panel/save-facilitator.js");

export const SaveFacilitator = Command.make(
  "SaveFacilitator",
  {
    args: {
      eventSlug: Schema.String,
      facilitatorSlug: Schema.NullOr(Schema.String),
      locale: Locale,
      values: FacilitatorFormValues,
    },
  },
  ({ eventSlug, facilitatorSlug, locale, values }) =>
    Effect.promise(() => saveFacilitatorModule).pipe(
      Effect.flatMap(({ saveFacilitator }) =>
        saveFacilitator({
          request: { eventSlug, facilitatorSlug, values },
          translator: translator(locale),
        })
      ),
      Effect.map(({ errors }) =>
        errors.length === 0
          ? FacilitatorFormMessage.Finished()
          : FacilitatorFormMessage.Failed({ errors })
      )
    )
);

const entryOf = (
  entries: readonly (readonly [string, string])[],
  field: string,
  fallback: string
) => entries.find(([name]) => name === field)?.[1] ?? fallback;

export const facilitatorValuesOf = (
  entries: readonly (readonly [string, string])[],
  current: FacilitatorFormValues
) => ({
  accreditationType: entryOf(
    entries,
    "accreditation_type",
    current.accreditationType
  ),
  assignMe: entries.some(([name]) => name === "assign_me"),
  displayName: entryOf(entries, "display_name", current.displayName),
  internalComment: entryOf(entries, "internal_comment", ""),
  isCollective: entries.some(([name]) => name === "is_collective"),
});

export const FacilitatorFormIsland = Html.component({
  message: FacilitatorFormMessage,
  model: Schema.Struct({
    errors: Schema.Array(FormError),
    isSaving: Schema.Boolean,
  }),
  name: "FacilitatorFormIsland",
  props: FacilitatorFormProps,
}).make({
  init: () => ({ errors: [], isSaving: false }),
  update: {
    Failed: ($, { errors }) => $.evolve({ errors, isSaving: false }),
    Finished: ($) => $.model,
    Submitted: ($, { entries }) =>
      $.model.isSaving
        ? $.evolve({})
        : $.evolve({ errors: [], isSaving: true }).run(
            SaveFacilitator.make({
              eventSlug: $.props.eventSlug,
              facilitatorSlug: Option.getOrNull($.props.facilitatorSlug),
              locale: $.props.locale,
              values: facilitatorValuesOf(entries, $.props.values),
            })
          ),
  },
  view: (h, model) =>
    FormShell(h, {
      errors: model.errors,
      flags: h.props,
      onSubmit: ({ entries }) => FacilitatorFormMessage.Submitted({ entries }),
      t: translator(h.props.locale),
    }),
});
