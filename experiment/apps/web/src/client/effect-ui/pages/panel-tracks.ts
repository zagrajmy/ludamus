import { FormError } from "@zagrajmy/core/panel/form-error";
import { Effect, Option, Schema } from "effect";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { cx } from "../../../ui/cx.js";
import type { Translator } from "../../../ui/i18n.js";
import { Locale, translator } from "../../../ui/i18n.js";
import {
  checkOutline,
  mapPinOutline,
  plusOutline,
  userOutline,
} from "../../../ui/icons.js";
import type { PanelCurrentEvent } from "../../panel/chrome.js";
import { eventPath } from "../../panel/chrome.js";
import type { TracksFlags } from "../../panel/tracks/flags.js";
import { TrackFormFlags, TrackFormValues } from "../../panel/tracks/flags.js";
import { LinkButton } from "../kit/button.js";
import { Icon } from "../kit/icon.js";
import {
  ConfirmButton,
  EmptyCard,
  InfoPopover,
  PillList,
  TableHead,
  TesseraTable,
} from "../kit/panel.js";
import { IslandSlot } from "../shell/islands.js";
import type { PanelPageView } from "./panel-view.js";

const NewTrack = <M>(h: Html.H<M>, slug: string, t: Translator) =>
  LinkButton(h, {
    href: eventPath(slug, "tracks/create/"),
    icon: plusOutline,
    text: t.t("New Track"),
  });

const TrackRowView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    t: Translator;
    track: TracksFlags["tracks"][number];
  }>
) => {
  const { event, t, track } = options;

  return h.tr
    .key(track.slug)
    .attr("role", "row")
    .class(
      "hover:bg-bg-tertiary max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-start max-sm:gap-x-3 max-sm:gap-y-2 max-sm:p-4"
    )
    .children(
      h.td
        .attr("role", "cell")
        .class(
          "px-6 py-4 text-sm font-medium text-foreground max-sm:p-0 max-sm:text-base"
        )
        .children(track.name),
      h.td
        .attr("role", "cell")
        .class("px-6 py-4 whitespace-nowrap text-sm max-sm:p-0")
        .children(
          track.isPublic
            ? h.span
                .class(
                  "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-success-bg text-success-text"
                )
                .children(t.t("Public"))
            : h.span
                .class(
                  "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-warning-bg text-warning-text"
                )
                .children(t.t("Private"))
        ),
      h.td
        .attr("role", "cell")
        .class(
          cx(
            "px-6 py-4 text-sm max-sm:col-span-2 max-sm:p-0",
            track.spaceNames.length === 0 && "max-sm:hidden"
          )
        )
        .children(
          PillList(h, { icon: mapPinOutline, items: track.spaceNames, t })
        ),
      h.td
        .attr("role", "cell")
        .class(
          cx(
            "px-6 py-4 text-sm max-sm:col-span-2 max-sm:p-0",
            track.managerNames.length === 0 && "max-sm:hidden"
          )
        )
        .attr("data-ph-mask", "")
        .children(
          PillList(h, { icon: userOutline, items: track.managerNames, t })
        ),
      h.td
        .attr("role", "cell")
        .class(
          "px-6 py-4 whitespace-nowrap text-right text-sm font-medium max-sm:col-span-2 max-sm:p-0 max-sm:pt-1 max-sm:text-left"
        )
        .children(
          h.a
            .attrs({
              "data-row-action": "",
              href: eventPath(event.slug, `tracks/${track.slug}/edit/`),
            })
            .class("text-primary hover:text-primary/80 mr-4")
            .children(t.t("Edit")),
          ConfirmButton(h, {
            class: "text-danger hover:text-danger/80",
            confirmLabel: t.t("Confirm"),
            eventSlug: event.slug,
            kind: "delete-track",
            label: t.t("Delete"),
            message: t.t("Are you sure you want to delete this track?"),
            next: eventPath(event.slug, "tracks/"),
            target: track.slug,
          })
        )
    );
};

export const tracksView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: TracksFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, flags, t } = options;

  return {
    content: [
      flags.tracks.length === 0
        ? EmptyCard(h, [
            h.p
              .class("text-foreground-muted mb-4")
              .children(
                t.t(
                  "No tracks yet. Add a track to organize proposals by thematic area."
                )
              ),
            NewTrack(h, event.slug, t),
          ])
        : TesseraTable(h, {
            body: [
              TableHead(
                h,
                [
                  { label: t.tc("place", "Name") },
                  { label: t.t("Visibility") },
                  { label: t.t("Spaces") },
                  { label: t.t("Organizers") },
                  { align: "right", label: t.t("Actions") },
                ],
                { stacked: true }
              ),
              h.tbody
                .attr("role", "rowgroup")
                .class("bg-bg-secondary divide-y divide-border max-sm:block")
                .children(
                  flags.tracks.map((track) =>
                    TrackRowView(h, { event, t, track })
                  )
                ),
            ],
            flush: true,
            stacked: true,
            tableClass: "max-sm:block",
          }),
      IslandSlot(h, "panel-confirm"),
    ],
    header: {
      actions: NewTrack(h, event.slug, t),
      adornment: InfoPopover(h, {
        body: t.t(
          "Tracks let you group proposals by thematic area. Public tracks are shown to proposers in the submission wizard and their sessions appear on the event schedule; sessions in private tracks stay off it."
        ),
        title: t.t("What are tracks?"),
      }),
      subtitle: [`${event.name} · ${t.t("Tracks")}`],
      title: t.t("Tracks"),
    },
  };
};

const checkboxLook =
  "w-4 h-4 rounded border-border text-primary focus:ring-primary";

const CheckboxGroup = <M>(
  h: Html.H<M>,
  options: Readonly<{
    choices: TrackFormFlags["spaces"];
    isMasked: boolean;
    label: string;
    name: string;
    selected: readonly number[];
  }>
) =>
  options.choices.length > 0 &&
  h.div.children(
    h.label
      .class("block text-sm font-medium text-foreground-secondary mb-1")
      .children(options.label),
    h.div
      .class("border border-border rounded-lg p-3 max-h-48 overflow-y-auto")
      .children(
        options.choices.map((choice) =>
          h.label
            .key(`${options.name}-${choice.id}`)
            .class("flex items-center gap-2 py-1 cursor-pointer")
            .children(
              h.input
                .attrs({
                  name: options.name,
                  type: "checkbox",
                  value: String(choice.id),
                })
                .attr(
                  "checked",
                  options.selected.includes(choice.id) ? "" : undefined
                )
                .class(checkboxLook),
              h.span
                .class("text-sm text-foreground")
                .attr("data-ph-mask", options.isMasked ? "" : undefined)
                .children(choice.name)
            )
        )
      )
  );

export const trackFormView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: TrackFormFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, flags, t } = options;
  const isEdit = Option.isSome(flags.trackSlug);
  const formId = trackFormId(isEdit);

  return {
    content: [h.div.class("panel-bleed").children(IslandSlot(h, "panel-form"))],
    header: {
      actions: h.div.class("flex items-center gap-3").children(
        LinkButton(h, {
          href: eventPath(event.slug, "tracks/"),
          text: t.t("Cancel"),
          variant: "secondary",
        }),
        h.button
          .attrs({ form: formId, type: "submit" })
          .class("btn btn-primary px-4 py-2 text-sm")
          .children(
            Icon(h, isEdit ? checkOutline : plusOutline, "w-4 h-4"),
            h.span
              .class("btn-label")
              .children(isEdit ? t.t("Save Changes") : t.t("Create Track"))
          )
      ),
      subtitle: [
        isEdit
          ? `${event.name} · ${t.t("Tracks")} · ${flags.values.name}`
          : `${event.name} · ${t.t("Tracks")}`,
      ],
      title: isEdit ? t.t("Edit Track") : t.t("New Track"),
    },
  };
};

const trackFormId = (isEdit: boolean) =>
  isEdit ? "track-edit-form" : "track-create-form";

const TrackFormBody = <M>(
  h: Html.H<M>,
  options: Readonly<{
    errors: readonly FormError[];
    flags: TrackFormFlags;
    onSubmit: (
      payload: Readonly<{
        entries: readonly (readonly [string, string])[];
      }>
    ) => M;
    t: Translator;
  }>
) => {
  const { flags, t } = options;
  const isEdit = Option.isSome(flags.trackSlug);

  const errorAlerts = options.errors.map((error) =>
    h.div
      .key(`${error.field}-${error.msgid}`)
      .class("alert alert-danger text-sm mb-4")
      .children(t.t(error.msgid, error.vars))
  );

  return h.form
    .attr("method", "post")
    .id(trackFormId(isEdit))
    .class("max-w-2xl")
    .on("submit", options.onSubmit)
    .children(
      errorAlerts,
      h.div.class("card").children(
        h.div.class("card-body").children(
          h.h3
            .class("text-lg font-semibold text-foreground mb-6")
            .children(t.t("Track Details")),
          h.div.class("space-y-6").children(
            h.div.children(
              h.label
                .attr("for", "id_name")
                .class(
                  "block text-sm font-medium text-foreground-secondary mb-1"
                )
                .children(t.tc("place", "Name")),
              h.input
                .id("id_name")
                .attrs({
                  name: "name",
                  placeholder: isEdit
                    ? undefined
                    : t.t("e.g., RPG, Board Games, LARP"),
                  type: "text",
                  value: flags.values.name,
                })
                .class(
                  "w-full border border-border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary"
                )
            ),
            h.div.children(
              h.label.class("flex items-center gap-2 cursor-pointer").children(
                h.input
                  .id("id_is_public")
                  .attrs({ name: "is_public", type: "checkbox" })
                  .attr("checked", flags.values.isPublic ? "" : undefined)
                  .class(checkboxLook),
                h.span
                  .class("text-sm font-medium text-foreground")
                  .children(t.t("Public track"))
              ),
              h.p
                .class("mt-1 text-xs text-foreground-muted")
                .children(
                  t.t(
                    "Public tracks are shown to proposers in the submission wizard, and their sessions appear on the event schedule."
                  )
                )
            ),
            CheckboxGroup(h, {
              choices: flags.spaces,
              isMasked: false,
              label: t.t("Spaces"),
              name: "space_pks",
              selected: flags.values.spaceIds,
            }),
            CheckboxGroup(h, {
              choices: flags.managers,
              isMasked: true,
              label: t.t("Managers"),
              name: "manager_pks",
              selected: flags.values.managerIds,
            })
          )
        )
      )
    );
};

export const TrackFormMessage = UiSchema.TaggedEnum({
  Failed: { errors: Schema.Array(FormError) },
  Finished: {},
  Submitted: {
    entries: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
  },
});

export const TrackFormProps = Schema.Struct({
  ...TrackFormFlags.fields,
  locale: Locale,
});

const saveTrackModule = import("../panel/save-track.js");

export const SaveTrack = Command.make(
  "SaveTrack",
  {
    args: {
      eventSlug: Schema.String,
      locale: Locale,
      trackSlug: Schema.NullOr(Schema.String),
      values: TrackFormValues,
    },
  },
  ({ eventSlug, locale, trackSlug, values }) =>
    Effect.promise(() => saveTrackModule).pipe(
      Effect.flatMap(({ saveTrack }) =>
        saveTrack({
          request: { eventSlug, trackSlug, values },
          translator: translator(locale),
        })
      ),
      Effect.map(({ errors }) =>
        errors.length === 0
          ? TrackFormMessage.Finished()
          : TrackFormMessage.Failed({ errors })
      )
    )
);

const idsOf = (
  entries: readonly (readonly [string, string])[],
  field: string
) =>
  entries.flatMap(([name, value]) => (name === field ? [Number(value)] : []));

export const trackValuesOf = (
  entries: readonly (readonly [string, string])[]
) => ({
  isPublic: entries.some(([name]) => name === "is_public"),
  managerIds: idsOf(entries, "manager_pks"),
  name: entries.find(([name]) => name === "name")?.[1] ?? "",
  spaceIds: idsOf(entries, "space_pks"),
});

export const TrackFormIsland = Html.component({
  message: TrackFormMessage,
  model: Schema.Struct({
    errors: Schema.Array(FormError),
    isSaving: Schema.Boolean,
  }),
  name: "TrackFormIsland",
  props: TrackFormProps,
}).make({
  init: () => ({ errors: [], isSaving: false }),
  update: {
    Failed: ($, { errors }) => $.evolve({ errors, isSaving: false }),
    Finished: ($) => $.model,
    Submitted: ($, { entries }) =>
      $.model.isSaving
        ? $.evolve({})
        : $.evolve({ errors: [], isSaving: true }).run(
            SaveTrack.make({
              eventSlug: $.props.eventSlug,
              locale: $.props.locale,
              trackSlug: Option.getOrNull($.props.trackSlug),
              values: trackValuesOf(entries),
            })
          ),
  },
  view: (h, model) =>
    TrackFormBody(h, {
      errors: model.errors,
      flags: h.props,
      onSubmit: ({ entries }) => TrackFormMessage.Submitted({ entries }),
      t: translator(h.props.locale),
    }),
});
