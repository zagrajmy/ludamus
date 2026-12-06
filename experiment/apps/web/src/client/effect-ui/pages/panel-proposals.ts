import { Effect, Option, Schema, Stream } from "effect";
import { Command, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import { Locale, translator } from "../../../ui/i18n.js";
import { clockOutline, plusOutline } from "../../../ui/icons.js";
import type { PanelCurrentEvent } from "../../panel/chrome.js";
import { eventPath } from "../../panel/chrome.js";
import type {
  ProposalColumn,
  ProposalRow,
  ProposalsFlags,
} from "../../panel/proposals/flags.js";
import {
  FilterField,
  ProposalFilters,
  TrackChoice,
} from "../../panel/proposals/flags.js";
import { proposalsQuery, trackFormQuery } from "../../panel/proposals/query.js";
import { NamedId, SessionStatusSchema } from "../../panel/schemas.js";
import {
  closestWithin,
  selectionEvents,
  syncBulkSelection,
} from "../kit/bulk.js";
import { LinkButton } from "../kit/button.js";
import { Checkbox } from "../kit/form.js";
import { RunButton, TableHead } from "../kit/panel.js";
import { StatusBadge } from "../kit/session-status.js";
import { TabShell } from "../kit/tabs.js";
import { IslandSlot } from "../shell/islands.js";
import type { PanelPageView } from "./panel-view.js";

const proposalTabs = (slug: string, query: string, t: Translator) => [
  {
    active: true,
    href: eventPath(slug, "proposals/"),
    key: "list",
    label: t.t("List"),
  },
  {
    active: false,
    href: eventPath(slug, "proposals/columns/"),
    key: "columns",
    label: t.t("Columns"),
  },
  {
    active: false,
    href: `${eventPath(slug, "proposals/export/")}?${query}`,
    key: "export",
    label: t.t("Export"),
  },
];

const queryOf = (fullPath: string) => fullPath.split("?")[1] ?? "";

const filterSelectClass =
  "filter-input w-full px-3 py-2 border border-border rounded-lg text-sm truncate";

const FilterLabel = <M>(h: Html.H<M>, forId: string, text: string) =>
  h.label
    .attrs({ for: forId, title: text })
    .class("block text-xs font-medium text-foreground-muted mb-1 truncate")
    .children(text);

const Choice = <M>(
  h: Html.H<M>,
  options: Readonly<{ label: string; selected: string; value: string }>
) =>
  h.option
    .key(options.value)
    .attr("value", options.value)
    .selected(options.value === options.selected)
    .children(options.label);

const statusChoices = (t: Translator) =>
  [
    ["pending", t.t("Pending")],
    ["accepted", t.t("Accepted")],
    ["on_hold", t.t("On hold")],
    ["rejected", t.t("Rejected")],
  ] as const;

type SortOrder = "ascending" | "descending" | "none";

const sortLooks: Readonly<Record<SortOrder, Readonly<{ glyph: string }>>> = {
  ascending: { glyph: "▲" },
  descending: { glyph: "▼" },
  none: { glyph: "↕" },
};

const sortOrderOf = (sort: string, key: string): SortOrder => {
  if (sort === key) {
    return "ascending";
  }

  return sort === `-${key}` ? "descending" : "none";
};

const SortHeader = <M>(
  h: Html.H<M>,
  options: Readonly<{
    column: ProposalColumn;
    flags: ProposalsFlags;
  }>
) => {
  const { column, flags } = options;

  const sortedHref = (value: string) => {
    const params = new URLSearchParams(queryOf(flags.fullPath));

    params.set("sort", value);
    params.delete("page");

    return `${flags.listPath}?${params.toString()}`;
  };

  const base =
    "text-left text-xs font-medium text-foreground-muted uppercase tracking-wider";

  const { sort } = flags.filters;
  const isAscending = sort === column.key;
  const order = sortOrderOf(sort, column.key);
  const { glyph } = sortLooks[order];

  return h.th
    .attrs({ "aria-sort": order, scope: "col" })
    .class(base)
    .children(
      h.a
        .attr("href", sortedHref(isAscending ? `-${column.key}` : column.key))
        .class(
          order === "none"
            ? "group flex items-center px-6 py-3 text-foreground-muted hover:text-foreground"
            : "flex items-center px-6 py-3 hover:text-foreground"
        )
        .children(
          column.label,
          h.span
            .attr("aria-hidden", "true")
            .class(
              order === "none"
                ? "ml-1 opacity-40 group-hover:opacity-70"
                : "ml-1"
            )
            .children(glyph)
        )
    );
};

const textOf = (
  options: Readonly<{
    column: ProposalColumn;
    flags: ProposalsFlags;
    row: ProposalRow;
  }>
) => {
  const { column, flags, row } = options;

  const texts: Readonly<Record<ProposalColumn["kind"], () => string>> = {
    created: () => row.createdLabel,
    status: () => "",
    text: () =>
      flags.cells.find((cell) => cell.id === row.id)?.values[column.key] ?? "",
  };

  return texts[column.kind]();
};

const RowView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: ProposalsFlags;
    row: ProposalRow;
    t: Translator;
  }>
) => {
  const { event, flags, row, t } = options;

  return h.tr
    .key(String(row.id))
    .class("hover:bg-bg-tertiary")
    .children(
      h.td.class("px-6 py-4").children(
        Checkbox(h, {
          ariaLabel: t.t("Select %(title)s", { title: row.title }),
        }).attrs({ "data-bulk-row": "", value: String(row.id) })
      ),
      flags.columns.map((column, index) => {
        const text = textOf({ column, flags, row });

        const cell =
          column.kind === "status"
            ? StatusBadge(h, {
                isScheduled: row.isScheduled,
                status: row.status,
                t,
              })
            : text;

        return h.td
          .key(column.key)
          .attr("title", text)
          .class(
            `px-6 py-4 max-w-xs truncate text-sm ${index === 0 ? "font-medium text-foreground" : "text-foreground-muted"}`
          )
          .children(
            index === 0
              ? h.a
                  .attrs({
                    "aria-label": row.title,
                    "data-row-action": "",
                    href: `${eventPath(event.slug, `proposals/${row.id}/`)}?${new URLSearchParams({ next: flags.fullPath }).toString()}`,
                  })
                  .class("text-primary hover:text-primary/80")
                  .children(cell)
              : cell
          );
      })
    );
};

const bulkActions = [
  { status: "accepted", variant: "primary" },
  { status: "on_hold", variant: "secondary" },
  { status: "pending", variant: "secondary" },
  { status: "rejected", variant: "danger" },
] as const;

const bulkLabels = (t: Translator) => ({
  accepted: t.t("Accept"),
  on_hold: t.t("Hold"),
  pending: t.t("Move to pending"),
  rejected: t.t("Reject"),
});

const BulkToolbar = <M>(h: Html.H<M>, t: Translator) =>
  h.div.id("bulk-status-form").children(
    h.div.class("flex flex-wrap items-center gap-2 mb-3").children(
      h.span
        .class("text-sm text-foreground-muted mr-1")
        .children(
          `${t.t("Selected:")} `,
          h.span.id("bulk-selected-count").children("0")
        ),
      h.span
        .class("text-sm text-foreground-muted")
        .children(t.t("Set status:")),
      bulkActions.map((action) =>
        h.button
          .key(action.status)
          .attrs({
            "data-bulk-action": action.status,
            disabled: "",
            type: "button",
          })
          .class(`btn btn-${action.variant} text-sm`)
          .children(bulkLabels(t)[action.status])
      )
    )
  );

const Results = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: ProposalsFlags;
    t: Translator;
  }>
) => {
  const { event, flags, t } = options;

  if (flags.rows.length > 0) {
    return [
      BulkToolbar(h, t),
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
                      ariaLabel: t.t("Select all proposals"),
                      id: "bulk-select-all",
                    }).attrs({ "data-bulk-all": "" })
                  ),
                flags.columns.map((column) => SortHeader(h, { column, flags }))
              )
            ),
            h.tbody
              .class("bg-bg-secondary divide-y divide-border")
              .children(
                flags.rows.map((row) => RowView(h, { event, flags, row, t }))
              )
          )
        )
      ),
    ];
  }

  const allStatuses = new URLSearchParams(queryOf(flags.fullPath));

  allStatuses.set("status", "all");

  return [
    h.div.class("card p-8 text-center").children(
      flags.hasProposals
        ? [
            h.p
              .class("text-foreground-muted mb-4")
              .children(t.t("No proposals match the current filters.")),
            flags.filterStatus !== "" &&
              LinkButton(h, {
                href: `${flags.listPath}?${allStatuses.toString()}`,
                text: t.t("Show all statuses"),
                variant: "secondary",
              }),
          ]
        : [
            h.p
              .class("text-foreground-muted mb-4")
              .children(t.t("No proposals submitted yet.")),
            NewProposal(h, event.slug, t),
          ]
    ),
  ];
};

const NewProposal = <M>(h: Html.H<M>, slug: string, t: Translator) =>
  LinkButton(h, {
    href: eventPath(slug, "proposals/create/"),
    icon: plusOutline,
    text: t.t("New Proposal"),
  });

const DeletedSection = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: ProposalsFlags;
    t: Translator;
  }>
) => {
  const { event, flags, t } = options;

  return flags.deleted.length === 0
    ? []
    : [
        h.h2
          .id("deleted-proposals")
          .class(
            "mt-8 mb-3 text-sm font-semibold text-foreground-muted uppercase tracking-wider"
          )
          .children(t.t("Recently deleted")),
        h.div.class("card overflow-hidden").children(
          h.div.class("overflow-x-auto").children(
            h.table.class("min-w-full divide-y divide-border").children(
              TableHead(h, [
                { label: t.t("Title") },
                { label: t.t("Presenter name") },
                { label: t.t("Status") },
                { align: "right", label: t.t("Actions") },
              ]),
              h.tbody.class("bg-bg-secondary divide-y divide-border").children(
                flags.deleted.map((row) =>
                  h.tr.key(String(row.id)).children(
                    h.td
                      .class(
                        "px-6 py-4 text-sm font-medium text-foreground max-w-xs truncate"
                      )
                      .children(row.title),
                    h.td
                      .attr("title", row.facilitatorName)
                      .class(
                        "px-6 py-4 max-w-xs truncate text-sm text-foreground-muted"
                      )
                      .children(row.facilitatorName),
                    h.td.class("px-6 py-4 whitespace-nowrap text-sm").children(
                      StatusBadge(h, {
                        isScheduled: row.isScheduled,
                        status: row.status,
                        t,
                      })
                    ),
                    h.td
                      .class("px-6 py-4 whitespace-nowrap text-sm text-right")
                      .children(
                        RunButton(h, {
                          class:
                            "btn btn-secondary px-4 py-2 text-sm max-md:w-full",
                          eventSlug: event.slug,
                          kind: "restore-proposal",
                          label: t.t("Restore"),
                          next: flags.fullPath,
                          target: String(row.id),
                        })
                      )
                  )
                )
              )
            )
          )
        ),
      ];
};

export const proposalsView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: ProposalsFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, flags, t } = options;
  const query = queryOf(flags.fullPath);

  return {
    content: [
      TabShell(h, {
        body: [
          IslandSlot(h, "proposal-filters"),
          h.div.id("proposals-results").children(Results(h, options)),
          ...DeletedSection(h, options),
          IslandSlot(h, "proposal-tools"),
          IslandSlot(h, "panel-confirm"),
        ],
        tabs: proposalTabs(event.slug, query, t),
      }),
    ],
    header: {
      actions: h.div.class("contents").children(
        NewProposal(h, event.slug, t),
        LinkButton(h, {
          href: eventPath(event.slug, "proposals/log/"),
          icon: clockOutline,
          text: t.t("Activity Log"),
          variant: "secondary",
        }),
        flags.tracks.length > 0 && IslandSlot(h, "proposal-track")
      ),
      subtitle: [`${event.name} · ${t.t("Submitted Proposals")}`],
      title: t.t("Proposals"),
    },
  };
};

const Field = Schema.Struct({ id: Schema.Int, value: Schema.String });

export const ProposalFiltersProps = Schema.Struct({
  categories: Schema.Array(NamedId),
  fields: Schema.Array(FilterField),
  filterStatus: Schema.String,
  filters: ProposalFilters,
  listPath: Schema.String,
  locale: Locale,
});

export const ProposalFiltersMessage = UiSchema.TaggedEnum({
  ChangedFilter: { name: Schema.String, value: Schema.String },
  LeftPage: {},
  SubmittedFilters: {},
});

export const LoadProposalList = Command.make(
  "LoadProposalList",
  { args: { href: Schema.String } },
  ({ href }) =>
    Effect.sync(() => {
      window.location.assign(href);
    }).pipe(Effect.as(ProposalFiltersMessage.LeftPage()))
);

const fieldPrefix = "field_";

const FiltersModel = Schema.Struct({
  category: Schema.String,
  fields: Schema.Array(Field),
  search: Schema.String,
  status: Schema.String,
});

const hrefOf = (
  props: typeof ProposalFiltersProps.Type,
  model: typeof FiltersModel.Type
) =>
  `${props.listPath}?${proposalsQuery(
    {
      ...props.filters,
      category: model.category,
      search: model.search,
      status: model.status,
    },
    model.fields
  )}`;

export const ProposalFiltersForm = Html.component({
  message: ProposalFiltersMessage,
  model: FiltersModel,
  name: "ProposalFilters",
  props: ProposalFiltersProps,
}).make({
  init: ($) =>
    $.set({
      category: $.props.filters.category,
      fields: $.props.fields.map(({ id, value }) => ({ id, value })),
      search: $.props.filters.search,
      status: $.props.filters.status,
    }),
  update: {
    ChangedFilter: ($, { name, value }) => {
      const next = name.startsWith(fieldPrefix)
        ? {
            ...$.model,
            fields: $.model.fields.map((field) =>
              field.id === Number(name.slice(fieldPrefix.length))
                ? { ...field, value }
                : field
            ),
          }
        : { ...$.model, [name]: value };

      return name === "search"
        ? $.evolve(next)
        : $.evolve(next).run(
            LoadProposalList.make({ href: hrefOf($.props, next) })
          );
    },
    LeftPage: ($) => $.model,
    SubmittedFilters: ($) =>
      $.run(LoadProposalList.make({ href: hrefOf($.props, $.model) })),
  },
  view: (h, model) => {
    const t = translator(h.props.locale);
    const { categories, fields, filterStatus, listPath } = h.props;

    return h.div.class("card p-4 mb-6").children(
      h.form
        .id("proposals-filter-form")
        .attr("method", "get")
        .class("flex flex-wrap gap-4 items-end")
        .on("submit", ProposalFiltersMessage.SubmittedFilters(), {
          preventDefault: true,
        })
        .children(
          h.div.class("w-full sm:w-48 min-w-0").children(
            FilterLabel(h, "filter-search", t.t("Search")),
            h.input
              .id("filter-search")
              .attrs({
                name: "search",
                placeholder: t.t(
                  "Search by title, facilitator or field values"
                ),
                type: "text",
              })
              .value(model.search)
              .class(
                "filter-input w-full px-3 py-2 border border-border rounded-lg text-sm"
              )
              .on("input", ({ value }) =>
                ProposalFiltersMessage.ChangedFilter({ name: "search", value })
              )
          ),
          categories.length > 0 &&
            h.div.class("w-full sm:w-48 min-w-0").children(
              FilterLabel(h, "filter-category", t.t("Category")),
              h.select
                .id("filter-category")
                .attr("name", "category")
                .class(filterSelectClass)
                .on("change", ({ value }) =>
                  ProposalFiltersMessage.ChangedFilter({
                    name: "category",
                    value,
                  })
                )
                .children(
                  Choice(h, {
                    label: t.t("All categories"),
                    selected: model.category,
                    value: "",
                  }),
                  categories.map((category) =>
                    Choice(h, {
                      label: category.name,
                      selected: model.category,
                      value: String(category.id),
                    })
                  )
                )
            ),
          h.div.class("w-full sm:w-48 min-w-0").children(
            FilterLabel(h, "filter-status", t.t("Status")),
            h.select
              .id("filter-status")
              .attr("name", "status")
              .class(filterSelectClass)
              .on("change", ({ value }) =>
                ProposalFiltersMessage.ChangedFilter({ name: "status", value })
              )
              .children(
                Choice(h, {
                  label: t.t("All statuses"),
                  selected: filterStatus === "" ? "all" : filterStatus,
                  value: "all",
                }),
                h.optgroup
                  .attr("label", t.t("Not on the timetable"))
                  .children(
                    statusChoices(t).map(([value, label]) =>
                      Choice(h, { label, selected: filterStatus, value })
                    )
                  ),
                h.optgroup.attr("label", t.t("On the timetable")).children(
                  Choice(h, {
                    label: t.t("Scheduled"),
                    selected: filterStatus,
                    value: "scheduled",
                  })
                )
              )
          ),
          fields.map((field) =>
            h.div
              .key(`field-${field.id}`)
              .class("w-full sm:w-48 min-w-0")
              .children(
                FilterLabel(h, `filter-field-${field.id}`, field.name),
                h.select
                  .id(`filter-field-${field.id}`)
                  .attr("name", `field_${field.id}`)
                  .class(filterSelectClass)
                  .on("change", ({ value }) =>
                    ProposalFiltersMessage.ChangedFilter({
                      name: `field_${field.id}`,
                      value,
                    })
                  )
                  .children(
                    Choice(h, {
                      label: "—",
                      selected:
                        model.fields.find((known) => known.id === field.id)
                          ?.value ?? field.value,
                      value: "",
                    }),
                    field.options.map((choice) =>
                      Choice(h, {
                        label: choice.label,
                        selected:
                          model.fields.find((known) => known.id === field.id)
                            ?.value ?? field.value,
                        value: choice.value,
                      })
                    )
                  )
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
                .attr("href", `${listPath}?status=all`)
                .class(
                  "px-4 py-2 text-foreground-muted hover:text-foreground-secondary text-sm"
                )
                .children(t.t("Clear"))
            )
        )
    );
  },
});

export const ProposalTrackProps = Schema.Struct({
  fields: Schema.Array(Field),
  filters: ProposalFilters,
  listPath: Schema.String,
  locale: Locale,
  tracks: Schema.Array(TrackChoice),
});

export const ProposalTrackMessage = UiSchema.TaggedEnum({
  ChangedTrack: { value: Schema.String },
  LeftPage: {},
});

export const LoadTrackScope = Command.make(
  "LoadTrackScope",
  { args: { href: Schema.String } },
  ({ href }) =>
    Effect.sync(() => {
      window.location.assign(href);
    }).pipe(Effect.as(ProposalTrackMessage.LeftPage()))
);

export const ProposalTrackScope = Html.component({
  message: ProposalTrackMessage,
  model: Schema.Struct({}),
  name: "ProposalTrackScope",
  props: ProposalTrackProps,
}).make({
  init: () => ({}),
  update: {
    ChangedTrack: ($, { value }) =>
      $.run(
        LoadTrackScope.make({
          href: `${$.props.listPath}?${trackFormQuery({
            fields: $.props.fields,
            filters: $.props.filters,
            statusValue: $.props.filters.status,
            track: value,
          })}`,
        })
      ),
    LeftPage: ($) => $.model,
  },
  view: (h) => {
    const t = translator(h.props.locale);
    const { track } = h.props.filters;

    return h.form
      .attr("method", "get")
      .class("flex min-w-0 max-w-full items-center gap-2")
      .children(
        h.label
          .attr("for", "track-scope")
          .class(
            "text-xs text-foreground-muted whitespace-nowrap hidden sm:inline"
          )
          .children(t.t("Track")),
        h.select
          .id("track-scope")
          .attr("name", "track")
          .class(
            "min-w-0 max-w-full sm:max-w-xs px-3 py-1.5 border border-border rounded-lg text-sm bg-bg-secondary text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
          )
          .on("change", ({ value }) =>
            ProposalTrackMessage.ChangedTrack({ value })
          )
          .children(
            Choice(h, { label: t.t("All tracks"), selected: track, value: "" }),
            Choice(h, {
              label: t.t("Multiple tracks"),
              selected: track,
              value: "multi",
            }),
            h.props.tracks.map((choice) =>
              h.option
                .key(String(choice.id))
                .attr("value", String(choice.id))
                .selected(track === String(choice.id))
                .class(choice.isManaged ? "font-semibold" : undefined)
                .children(choice.isManaged ? `★ ${choice.name}` : choice.name)
            )
          )
      );
  },
});

export const ProposalToolsProps = Schema.Struct({
  eventSlug: Schema.String,
  fullPath: Schema.String,
  locale: Locale,
});

export const ProposalToolsMessage = UiSchema.TaggedEnum({
  ChangedSelection: { checked: Schema.Boolean, isAll: Schema.Boolean },
  ClickedBulk: { status: SessionStatusSchema },
  Finished: {},
  SyncedSelection: {},
});

export const SyncProposalSelection = Command.make(
  "SyncProposalSelection",
  { args: { checked: Schema.Boolean, isAll: Schema.Boolean } },
  ({ checked, isAll }) =>
    syncBulkSelection({ checked, enableActions: true, isAll }).pipe(
      Effect.as(ProposalToolsMessage.SyncedSelection())
    )
);

const bulkStatusModule = import("../panel/bulk-status.js");

export const BulkChange = Command.make(
  "BulkChange",
  {
    args: {
      eventSlug: Schema.String,
      locale: Locale,
      reloadHref: Schema.String,
      status: SessionStatusSchema,
    },
  },
  ({ eventSlug, locale, reloadHref, status }) =>
    Effect.promise(async () => await bulkStatusModule).pipe(
      Effect.flatMap(({ bulkChangeStatus }) =>
        bulkChangeStatus({
          eventSlug,
          reloadHref,
          status,
          translator: translator(locale),
        })
      ),
      Effect.as(ProposalToolsMessage.Finished())
    )
);

const bulkClicks = Subscription.make("ProposalBulkClicks", "click", () =>
  Stream.fromEventListener<MouseEvent>(document, "click").pipe(
    Stream.map((event) =>
      closestWithin(event, "[data-bulk-action]").pipe(
        Option.flatMap((button) =>
          Schema.decodeUnknownOption(SessionStatusSchema)(
            button.dataset.bulkAction
          )
        ),
        Option.map((status) => ProposalToolsMessage.ClickedBulk({ status }))
      )
    ),
    Stream.filter(Option.isSome),
    Stream.map((message) => message.value)
  )
);

const proposalSelection = Subscription.make(
  "ProposalSelectionChanges",
  "change",
  () => selectionEvents.pipe(Stream.map(ProposalToolsMessage.ChangedSelection))
);

export const ProposalTools = Html.component({
  message: ProposalToolsMessage,
  model: Schema.Struct({ isSaving: Schema.Boolean }),
  name: "ProposalTools",
  props: ProposalToolsProps,
}).make({
  init: () => ({ isSaving: false }),
  subscriptions: () => [bulkClicks, proposalSelection],
  update: {
    ChangedSelection: ($, { checked, isAll }) =>
      $.run(SyncProposalSelection.make({ checked, isAll })),
    ClickedBulk: ($, { status }) =>
      $.model.isSaving
        ? $.evolve({})
        : $.evolve({ isSaving: true }).run(
            BulkChange.make({
              eventSlug: $.props.eventSlug,
              locale: $.props.locale,
              reloadHref: $.props.fullPath,
              status,
            })
          ),
    Finished: ($) => $.evolve({ isSaving: false }),
    SyncedSelection: ($) => $.model,
  },
  view: (h) => h.text(""),
});
