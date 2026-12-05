import { Effect, Option, Schema, Stream } from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { bullet } from "../../../features/shell/title.js";
import type { PageTitle } from "../../../features/shell/title.js";
import type { Translator } from "../../../ui/i18n.js";
import { Locale, translator } from "../../../ui/i18n.js";
import {
  exclamationTriangleOutline,
  pencilSquareOutline,
  plusOutline,
  trashOutline,
} from "../../../ui/icons.js";
import type {
  PanelChromeFlags,
  PanelCurrentEvent,
} from "../../panel/chrome.js";
import { eventPath } from "../../panel/chrome.js";
import { FacilitatorFilters } from "../../panel/facilitators/flags.js";
import type {
  FacilitatorColumn,
  FacilitatorRow,
  FacilitatorsFlags,
} from "../../panel/facilitators/flags.js";
import {
  accreditationChoices,
  cellValue,
  columnLabel,
  facilitatorTabs,
  truncate,
} from "../../panel/facilitators/labels.js";
import { facilitatorsQuery } from "../../panel/facilitators/query.js";
import type { ShellFlags } from "../../shell/flags.js";
import { LinkButton } from "../kit/button.js";
import { Checkbox, FieldLabel, SelectField, TextField } from "../kit/form.js";
import { Icon } from "../kit/icon.js";
import { TabShell } from "../kit/tabs.js";
import { IslandSlot } from "../shell/islands.js";
import { PanelFrame } from "../shell/panel-frame.js";
import type { PanelHeaderView } from "../shell/panel-frame.js";

const bulkActions = [
  { label: "Delete", variant: "danger" },
  { label: "Mark as guest", variant: "secondary" },
  { label: "Merge selected", variant: "secondary" },
] as const;

const NewFacilitator = <M>(h: Html.H<M>, slug: string, t: Translator) =>
  LinkButton(h, {
    href: eventPath(slug, "facilitators/create/"),
    icon: plusOutline,
    text: t.t("New Facilitator"),
  });

export const facilitatorsHeader = <M>(
  h: Html.H<M>,
  options: Readonly<{ event: PanelCurrentEvent; t: Translator }>
): PanelHeaderView<M> => ({
  actions: NewFacilitator(h, options.event.slug, options.t),
  subtitle: [`${options.event.name} · ${options.t.t("Facilitators")}`],
  title: options.t.t("Facilitators"),
});

const BulkToolbar = <M>(
  h: Html.H<M>,
  options: Readonly<{
    actions: readonly Readonly<{
      label: string;
      variant: "danger" | "secondary";
    }>[];
    t: Translator;
  }>
) =>
  h.div.id("bulk-status-form").children(
    h.div.class("flex flex-wrap items-center gap-2 mb-3").children(
      h.span
        .class("text-sm text-foreground-muted mr-1")
        .children(
          `${options.t.t("Selected:")} `,
          h.span.id("bulk-selected-count").children("0")
        ),
      options.actions.map((action) =>
        h.button
          .key(action.label)
          .attrs({
            "data-bulk-action": "",
            disabled: "",
            title: options.t.t("Not available in this version yet."),
            type: "button",
          })
          .class(`btn btn-${action.variant} text-sm`)
          .children(action.label)
      )
    )
  );

const sortArrows = {
  ascending: "▲",
  descending: "▼",
  none: "↕",
} as const;

const sortOrderOf = (sort: string, column: FacilitatorColumn) => {
  if (sort === column) {
    return "ascending" as const;
  }

  return sort === `-${column}` ? ("descending" as const) : ("none" as const);
};

const SortHeader = <M>(
  h: Html.H<M>,
  options: Readonly<{
    column: FacilitatorColumn;
    filters: FacilitatorFilters;
    label: string;
    listPath: string;
  }>
) => {
  const { column, filters } = options;
  const sort = filters.sort === "" ? "name" : filters.sort;

  const query = (value: string) =>
    `${options.listPath}?${new URLSearchParams({ ...filters, sort: value }).toString()}`;

  const base =
    "text-left text-xs font-medium text-foreground-muted uppercase tracking-wider";

  const order = sortOrderOf(sort, column);
  const isSorted = order !== "none";
  const href = query(order === "ascending" ? `-${column}` : column);

  return h.th
    .key(column)
    .attrs({ "aria-sort": order, scope: "col" })
    .class(base)
    .children(
      h.a
        .attr("href", href)
        .class(
          isSorted
            ? "flex items-center px-6 py-3 hover:text-foreground"
            : "group flex items-center px-6 py-3 text-foreground-muted hover:text-foreground"
        )
        .children(
          options.label,
          h.span
            .attr("aria-hidden", "true")
            .class(isSorted ? "ml-1" : "ml-1 opacity-40 group-hover:opacity-70")
            .children(sortArrows[order])
        )
    );
};

const FacilitatorRowView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    columns: readonly FacilitatorColumn[];
    event: PanelCurrentEvent;
    row: FacilitatorRow;
    t: Translator;
  }>
) => {
  const { event, row, t } = options;
  const detailHref = eventPath(event.slug, `facilitators/${row.slug}/`);

  return h.tr
    .key(row.slug)
    .class("group/row hover:bg-bg-tertiary")
    .children(
      h.td.class("px-6 py-4").children(
        Checkbox(h, {
          ariaLabel: t.t("Select %(name)s", { name: row.displayName }),
        }).attrs({ "data-bulk-row": "" })
      ),
      options.columns.map((column, index) => {
        const value = cellValue(row, column, t);

        return h.td
          .key(column)
          .attr("title", value)
          .class(
            `px-6 py-4 whitespace-nowrap text-sm ${index === 0 ? "font-medium text-foreground" : "text-foreground-muted"}`
          )
          .children(
            index === 0
              ? h.a
                  .attrs({
                    "aria-label": row.displayName,
                    "data-row-action": "",
                    href: detailHref,
                  })
                  .class("text-primary hover:text-primary/80")
                  .children(truncate(value, 50))
              : truncate(value, 40)
          );
      }),
      h.td
        .class("px-6 py-4 whitespace-nowrap text-right text-sm font-medium")
        .children(
          h.div.class("inline-flex items-center gap-3 justify-end").children(
            h.button
              .attrs({
                "aria-label": t.t("Delete %(name)s", {
                  name: row.displayName,
                }),
                "data-delete-facilitator": row.slug,
                "data-facilitator-name": row.displayName,
                title: t.t("Delete"),
                type: "button",
              })
              .class(
                "text-foreground-muted hover:text-danger inline-flex items-center"
              )
              .children(Icon(h, trashOutline, "w-4 h-4")),
            h.a
              .attr(
                "href",
                eventPath(event.slug, `facilitators/${row.slug}/edit/`)
              )
              .class(
                "text-primary hover:text-primary/80 inline-flex items-center"
              )
              .children(
                Icon(h, pencilSquareOutline, "w-4 h-4 mr-1"),
                t.t("Edit")
              )
          )
        )
    );
};

const filtersActive = (filters: FacilitatorFilters) =>
  filters.search !== "" ||
  filters.accreditation !== "" ||
  filters.organizer !== "";

const NoRows = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: FacilitatorsFlags;
    t: Translator;
  }>
) =>
  filtersActive(options.flags.filters)
    ? h.div
        .class("card p-8 text-center")
        .children(
          h.p
            .class("text-foreground-muted mb-4")
            .children(options.t.t("No facilitators match your filters.")),
          h.a
            .attr("href", options.flags.listPath)
            .class("btn btn-secondary text-sm")
            .children(options.t.t("Clear filters"))
        )
    : h.div
        .class("card p-8 text-center")
        .children(
          h.p
            .class("text-foreground-muted mb-4")
            .children(options.t.t("No facilitators yet.")),
          NewFacilitator(h, options.event.slug, options.t)
        );

const Results = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: FacilitatorsFlags;
    t: Translator;
  }>
) => {
  const { event, flags, t } = options;

  if (flags.rows.length === 0) {
    return NoRows(h, options);
  }

  return [
    BulkToolbar(h, {
      actions: bulkActions.map((action) => ({
        label: t.t(action.label),
        variant: action.variant,
      })),
      t,
    }),
    h.div.class("card overflow-hidden").children(
      h.div.class("overflow-x-auto").children(
        h.table.class("min-w-full divide-y divide-border").children(
          h.thead.class("bg-bg-tertiary").children(
            h.tr.children(
              h.th
                .attr("scope", "col")
                .class("px-6 py-3 w-12")
                .children(
                  Checkbox(h, {
                    ariaLabel: t.t("Select all facilitators"),
                    id: "bulk-select-all",
                  }).attrs({ "data-bulk-all": "" })
                ),
              flags.columns.map((column) =>
                SortHeader(h, {
                  column,
                  filters: flags.filters,
                  label: columnLabel(column, t),
                  listPath: flags.listPath,
                })
              ),
              h.th
                .attr("scope", "col")
                .class(
                  "px-6 py-3 text-right text-xs font-medium text-foreground-muted uppercase tracking-wider"
                )
                .children(t.t("Actions"))
            )
          ),
          h.tbody.class("divide-y divide-border").children(
            flags.rows.map((row) =>
              FacilitatorRowView(h, {
                columns: flags.columns,
                event,
                row,
                t,
              })
            )
          )
        )
      )
    ),
  ];
};

export const FacilitatorsContent = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: FacilitatorsFlags;
    t: Translator;
  }>
) => {
  const { flags } = options;

  return TabShell(h, {
    body: [
      (flags.rows.length > 0 || filtersActive(flags.filters)) &&
        IslandSlot(h, "panel-filters"),
      h.div.id("facilitators-results").children(Results(h, options)),
      IslandSlot(h, "panel-tools"),
    ],
    tabs: facilitatorTabs(options.event.slug, options.t).map((tab) => ({
      ...tab,
      active: tab.key === "list",
    })),
  });
};

export const FacilitatorFiltersMessage = UiSchema.TaggedEnum({
  ChangedAccreditation: { value: Schema.String },
  ChangedOrganizer: { value: Schema.String },
  ChangedSearch: { value: Schema.String },
  LeftPage: {},
  SubmittedFilters: {},
});

export const LoadFilteredList = Command.make(
  "LoadFilteredList",
  { args: { href: Schema.String } },
  ({ href }) =>
    Effect.sync(() => {
      window.location.assign(href);
    }).pipe(Effect.as(FacilitatorFiltersMessage.LeftPage()))
);

export const FacilitatorFiltersProps = Schema.Struct({
  filters: FacilitatorFilters,
  listPath: Schema.String,
  locale: Locale,
});

const filteredHref = (
  props: typeof FacilitatorFiltersProps.Type,
  filters: FacilitatorFilters
) => `${props.listPath}?${facilitatorsQuery(filters)}`;

export const FacilitatorFiltersForm = Html.component({
  message: FacilitatorFiltersMessage,
  model: Schema.Struct({
    accreditation: Schema.String,
    organizer: Schema.String,
    search: Schema.String,
  }),
  name: "FacilitatorFilters",
  props: FacilitatorFiltersProps,
}).make({
  init: ($) =>
    $.set({
      accreditation: $.props.filters.accreditation,
      organizer: $.props.filters.organizer,
      search: $.props.filters.search,
    }),
  update: {
    ChangedAccreditation: ($, { value }) =>
      $.evolve({ accreditation: value }).run(
        LoadFilteredList.make({
          href: filteredHref($.props, {
            ...$.props.filters,
            accreditation: value,
            organizer: $.model.organizer,
            search: $.model.search,
          }),
        })
      ),
    ChangedOrganizer: ($, { value }) =>
      $.evolve({ organizer: value }).run(
        LoadFilteredList.make({
          href: filteredHref($.props, {
            ...$.props.filters,
            accreditation: $.model.accreditation,
            organizer: value,
            search: $.model.search,
          }),
        })
      ),
    ChangedSearch: ($, { value }) => $.evolve({ search: value }),
    LeftPage: ($) => $.model,
    SubmittedFilters: ($) =>
      $.run(
        LoadFilteredList.make({
          href: filteredHref($.props, {
            ...$.props.filters,
            accreditation: $.model.accreditation,
            organizer: $.model.organizer,
            search: $.model.search,
          }),
        })
      ),
  },
  view: (h, model) => {
    const t = translator(h.props.locale);
    const { sort } = h.props.filters;
    const hasCustomSort = sort !== "" && sort !== "name";

    return h.div.class("card p-4 mb-6").children(
      h.form
        .id("facilitators-filter-form")
        .attr("method", "get")
        .class("flex flex-wrap gap-4 items-end")
        .on("submit", FacilitatorFiltersMessage.SubmittedFilters(), {
          preventDefault: true,
        })
        .children(
          hasCustomSort &&
            h.input
              .attrs({ name: "sort", type: "hidden" })
              .value(h.props.filters.sort),
          h.div.class("w-full sm:w-64 min-w-0").children(
            FieldLabel(h, { forId: "filter-search", text: t.t("Search") }),
            TextField(h, {
              id: "filter-search",
              name: "search",
              placeholder: t.t("Name, linked user or field values"),
              value: model.search,
            }).on("input", ({ value }) =>
              FacilitatorFiltersMessage.ChangedSearch({ value })
            )
          ),
          h.div.class("w-full sm:w-48 min-w-0").children(
            FieldLabel(h, {
              forId: "filter-accreditation",
              text: t.t("Accreditation"),
            }),
            SelectField(h, {
              choices: [
                { label: t.t("All accreditations"), value: "" },
                ...accreditationChoices(t),
              ],
              id: "filter-accreditation",
              name: "accreditation",
              selected: model.accreditation,
            }).on("change", ({ value }) =>
              FacilitatorFiltersMessage.ChangedAccreditation({ value })
            )
          ),
          h.div.class("w-full sm:w-48 min-w-0").children(
            FieldLabel(h, {
              forId: "filter-organizer",
              text: t.t("Organizer"),
            }),
            SelectField(h, {
              choices: [
                { label: t.t("All organizers"), value: "" },
                { label: t.t("Mine"), value: "mine" },
                { label: t.t("Nobody"), value: "unassigned" },
              ],
              id: "filter-organizer",
              name: "organizer",
              selected: model.organizer,
            }).on("change", ({ value }) =>
              FacilitatorFiltersMessage.ChangedOrganizer({ value })
            )
          ),
          h.div
            .class("flex items-center gap-2")
            .children(
              h.button
                .attr("type", "submit")
                .class("sr-only")
                .children(t.t("Filter")),
              h.a
                .attr("href", h.props.listPath)
                .class("btn btn-secondary px-4 py-2 text-sm")
                .children(t.t("Clear"))
            )
        )
    );
  },
});

export const FacilitatorToolsMessage = UiSchema.TaggedEnum({
  CancelledDelete: {},
  ChangedSelection: { checked: Schema.Boolean, isAll: Schema.Boolean },
  ClickedDelete: { name: Schema.String, slug: Schema.String },
  ConfirmedDelete: {},
  LeftPage: {},
  SyncedSelection: {},
});

export const SyncSelection = Command.make(
  "SyncSelection",
  { args: { checked: Schema.Boolean, isAll: Schema.Boolean } },
  ({ checked, isAll }) =>
    Effect.sync(() => {
      const rows = [
        ...document.querySelectorAll<HTMLInputElement>("[data-bulk-row]"),
      ];

      if (isAll) {
        for (const row of rows) {
          row.checked = checked;
        }
      }

      const selected = rows.filter((row) => row.checked).length;

      const all = document.querySelector<HTMLInputElement>("[data-bulk-all]");

      if (all !== null) {
        all.checked = rows.length > 0 && selected === rows.length;
      }

      const count = document.querySelector("#bulk-selected-count");

      if (count !== null) {
        count.textContent = String(selected);
      }
    }).pipe(Effect.as(FacilitatorToolsMessage.SyncedSelection()))
);

export const DeleteFacilitator = Command.make(
  "DeleteFacilitator",
  {
    args: {
      eventSlug: Schema.String,
      facilitatorSlug: Schema.String,
      locale: Locale,
      next: Schema.String,
    },
  },
  ({ eventSlug, facilitatorSlug, locale, next }) =>
    Effect.promise(
      async () => await import("../panel/delete-facilitator.js")
    ).pipe(
      Effect.flatMap(({ deleteFacilitator }) =>
        deleteFacilitator({
          eventSlug,
          facilitatorSlug,
          next,
          translator: translator(locale),
        })
      ),
      Effect.as(FacilitatorToolsMessage.LeftPage())
    )
);

export const FacilitatorToolsProps = Schema.Struct({
  eventSlug: Schema.String,
  listPath: Schema.String,
  locale: Locale,
});

const closestWithin = (event: Event, selector: string) =>
  event.target instanceof Element
    ? Option.fromNullishOr(event.target.closest(selector)).pipe(
        Option.filter(
          (element): element is HTMLElement => element instanceof HTMLElement
        )
      )
    : Option.none<HTMLElement>();

const deleteClicks = Subscription.make("FacilitatorDeleteClicks", "click", () =>
  Stream.fromEventListener<MouseEvent>(document, "click").pipe(
    Stream.map((event) =>
      closestWithin(event, "[data-delete-facilitator]").pipe(
        Option.flatMap((button) =>
          Option.all({
            name: Option.fromNullishOr(button.dataset.facilitatorName),
            slug: Option.fromNullishOr(button.dataset.deleteFacilitator),
          })
        ),
        Option.map(FacilitatorToolsMessage.ClickedDelete)
      )
    ),
    Stream.filter(Option.isSome),
    Stream.map((message) => message.value)
  )
);

const selectionChanges = Subscription.make(
  "FacilitatorSelectionChanges",
  "change",
  () =>
    Stream.fromEventListener<Event>(document, "change").pipe(
      Stream.map((event) =>
        closestWithin(event, "[data-bulk-row], [data-bulk-all]").pipe(
          Option.filter(
            (element): element is HTMLInputElement =>
              element instanceof HTMLInputElement
          ),
          Option.map((input) =>
            FacilitatorToolsMessage.ChangedSelection({
              checked: input.checked,
              isAll: Object.hasOwn(input.dataset, "bulkAll"),
            })
          )
        )
      ),
      Stream.filter(Option.isSome),
      Stream.map((message) => message.value)
    )
);

const ConfirmDialog = <M>(
  h: Html.H<M>,
  options: Readonly<{
    cancel: M;
    confirm: M;
    name: string;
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
            h.span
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
            .children(
              options.t.t(
                "Delete %(name)s? They disappear from the program; you can restore them later.",
                { name: options.name }
              )
            )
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
            .children(options.t.t("Delete"))
        )
    );

export const FacilitatorTools = Html.component({
  message: FacilitatorToolsMessage,
  model: Schema.Struct({
    pending: Schema.NullOr(
      Schema.Struct({ name: Schema.String, slug: Schema.String })
    ),
  }),
  name: "FacilitatorTools",
  props: FacilitatorToolsProps,
}).make({
  init: () => ({ pending: null }),
  subscriptions: () => [deleteClicks, selectionChanges],
  update: {
    CancelledDelete: ($) => $.evolve({ pending: null }),
    ChangedSelection: ($, { checked, isAll }) =>
      $.run(SyncSelection.make({ checked, isAll })),
    ClickedDelete: ($, { name, slug }) => $.evolve({ pending: { name, slug } }),
    ConfirmedDelete: ($) => {
      const { pending } = $.model;

      return pending === null
        ? $.evolve({})
        : $.evolve({ pending: null }).run(
            DeleteFacilitator.make({
              eventSlug: $.props.eventSlug,
              facilitatorSlug: pending.slug,
              locale: $.props.locale,
              next: $.props.listPath,
            })
          );
    },
    LeftPage: ($) => $.model,
    SyncedSelection: ($) => $.model,
  },
  view: (h, model) =>
    model.pending === null
      ? h.text("")
      : ConfirmDialog(h, {
          cancel: FacilitatorToolsMessage.CancelledDelete(),
          confirm: FacilitatorToolsMessage.ConfirmedDelete(),
          name: model.pending.name,
          t: translator(h.props.locale),
        }),
});

export const facilitatorsTitle = (
  chrome: PanelChromeFlags,
  t: Translator
): PageTitle => ({
  name: Option.match(chrome.currentEvent, {
    onNone: () => t.t("Facilitators"),
    onSome: (event) => `${t.t("Facilitators")}${bullet}${event.name}`,
  }),
  sphereSuffix: false,
});

export const PanelFacilitatorsPage = <M>(
  h: Html.H<M>,
  options: Readonly<{
    chrome: PanelChromeFlags;
    flags: FacilitatorsFlags;
    shell: ShellFlags;
    t: Translator;
  }>
) => {
  const { chrome, flags, shell, t } = options;

  return Option.match(chrome.currentEvent, {
    onNone: () =>
      PanelFrame(h, {
        chrome,
        content: [h.text("")],
        header: { subtitle: [], title: t.t("Facilitators") },
        shell,
        t,
      }),
    onSome: (event) =>
      PanelFrame(h, {
        chrome,
        content: [FacilitatorsContent(h, { event, flags, t })],
        header: facilitatorsHeader(h, { event, t }),
        shell,
        t,
      }),
  });
};
