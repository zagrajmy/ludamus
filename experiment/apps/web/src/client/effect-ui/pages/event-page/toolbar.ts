import { Option } from "effect";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import { cx } from "../../../../ui/cx.js";
import type { Translator } from "../../../../ui/i18n.js";
import {
  adjustmentsHorizontalMini,
  checkMini,
  chevronUpDownMini,
  funnelOutline,
  listBulletMini,
  magnifyingGlassMini,
  tableCellsMini,
  xMarkMini,
} from "../../../../ui/icons.js";
import {
  comboboxBaseId,
  comboboxInputId,
  openFor,
  selectedLabel,
  shownOptions,
} from "../../../event-page/combobox.js";
import {
  activeChips,
  statusLabel,
  statusValues,
} from "../../../event-page/filters.js";
import type {
  ComboboxId,
  FlagId,
  SelectId,
} from "../../../event-page/filters.js";
import type { ScheduleView } from "../../../event-page/flags.js";
import { stringListJson } from "../../../json-text.js";
import { Icon } from "../../kit/icon.js";
import { ScheduleIslandMessage } from "./island-model.js";
import type {
  ScheduleIslandModel,
  ScheduleIslandProps,
} from "./island-model.js";

type Message = typeof ScheduleIslandMessage.Type;

type H = Html.H<Message>;

type State = Readonly<{
  model: typeof ScheduleIslandModel.Type;
  props: typeof ScheduleIslandProps.Type;
  t: Translator;
}>;

const LABEL_CLASS =
  "text-xs font-bold uppercase tracking-widest text-foreground-muted";

const SELECT_CLASS =
  "filter-input transition-[border-color,box-shadow] duration-150 w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border bg-bg-secondary text-foreground";

const Group = (
  h: H,
  options: Readonly<{
    children: View.Children<Message, never>;
    extraClass?: string;
    hidden?: boolean | undefined;
    id?: string | undefined;
  }>
) =>
  h.div
    .attr("id", options.id)
    .class(
      "flex flex-col gap-1.5",
      options.extraClass,
      options.hidden === true && "hidden"
    )
    .children(options.children);

const FieldLabel = (
  h: H,
  options: Readonly<{ forId: string; id?: string; text: string }>
) =>
  h.label
    .attr("id", options.id)
    .class(LABEL_CLASS)
    .attr("for", options.forId)
    .children(options.text);

const SelectControl = (
  h: H,
  options: Readonly<{
    id: string;
    name?: string;
    onChange: (value: string) => Message;
    options: readonly Readonly<{ label: string; value: string }>[];
    value: string;
  }>
) =>
  h.select
    .id(options.id)
    .attr("name", options.name)
    .class(SELECT_CLASS)
    .value(options.value)
    .on("change", ({ value }) => options.onChange(value))
    .children(
      options.options.map((option) =>
        h.option
          .key(option.value)
          .attr("value", option.value)
          .selected(option.value === options.value)
          .children(option.label)
      )
    );

const FlagToggle = (
  h: H,
  options: Readonly<{
    checked: boolean;
    domId: string;
    id: FlagId;
    label: string;
  }>
) =>
  h.label
    .class(
      "inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-bg-tertiary text-sm font-medium text-foreground whitespace-nowrap cursor-pointer select-none transition-colors duration-150 hover:bg-border has-checked:bg-primary-light has-checked:text-primary"
    )
    .children(
      h.input
        .attr("type", "checkbox")
        .id(options.domId)
        .class(
          "w-4 h-4 rounded border border-border accent-primary shrink-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2"
        )
        .checked(options.checked)
        .on(
          "change",
          ScheduleIslandMessage.ToggledFlag({
            checked: !options.checked,
            id: options.id,
          })
        ),
      h.span.children(options.label)
    );

const comboKey = (id: ComboboxId, key: string, isOpen: boolean) =>
  key === "ArrowDown" ||
  key === "ArrowUp" ||
  ((key === "Enter" || key === "Escape") && isOpen)
    ? ScheduleIslandMessage.PressedComboboxKey({ id, key })
    : undefined;

const OptionRow = (
  h: H,
  options: Readonly<{
    active: number;
    baseId: string;
    choice: Readonly<{ label: string; value: string }>;
    id: ComboboxId;
    index: number;
    isChosen: boolean;
  }>
) => {
  const { active, choice, id, index } = options;

  return h.li
    .key(choice.value)
    .id(`${options.baseId}-option-${index}`)
    .attr("role", "option")
    .attr("aria-selected", options.isChosen ? "true" : "false")
    .attr("data-active", index === active ? "" : undefined)
    .attr("data-chosen", options.isChosen ? "" : undefined)
    .class(
      "group flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-foreground data-[active]:bg-bg-tertiary data-[chosen]:font-semibold"
    )
    .on("pointermove", () =>
      index === active
        ? undefined
        : ScheduleIslandMessage.HoveredOption({ id, index })
    )
    .on("pointerup", ({ pointerType }) =>
      ScheduleIslandMessage.PickedOption({
        id,
        pointerType,
        value: choice.value,
      })
    )
    .children(
      h.span
        .attr("data-combobox-option-label", "")
        .class("grow truncate")
        .children(choice.label),
      Icon(
        h,
        checkMini,
        "size-4 text-primary opacity-0 group-data-[chosen]:opacity-100"
      )
    );
};

const Combobox = (
  h: H,
  options: Readonly<{
    emptyText?: string;
    id: ComboboxId;
    placeholder: string;
    state: State;
    toggleLabel?: string;
  }>
) => {
  const { id, state } = options;
  const { model, props } = state;
  const baseId = comboboxBaseId(id);
  const inputId = comboboxInputId(id);
  const listboxId = `${baseId}-listbox`;
  const open = openFor(model.combobox, id);
  const isOpen = Option.isSome(open);
  const query = open.pipe(Option.flatMap((current) => current.query));
  const shown = shownOptions({ choices: props.choices, id, query });

  const active = Option.match(open, {
    onNone: () => -1,
    onSome: (current) => current.active,
  });

  const selected = model.filters[id];

  const value = Option.getOrElse(query, () =>
    selectedLabel({ choices: props.choices, filters: model.filters, id })
  );

  return h.div
    .class("relative")
    .attr("data-combobox", "")
    .attr("data-combobox-multiple", "")
    .on("focusout", ({ within }) =>
      within ? undefined : ScheduleIslandMessage.BlurredCombobox({ id })
    )
    .children(
      h.input
        .attr("type", "hidden")
        .id(baseId)
        .attr("value", stringListJson(selected))
        .attr("data-combobox-value", ""),
      h.div.attr("data-combobox-shell", "").children(
        h.input
          .attr("type", "text")
          .id(inputId)
          .attr("role", "combobox")
          .attr("aria-autocomplete", "list")
          .attr("aria-expanded", isOpen ? "true" : "false")
          .attr("aria-controls", isOpen ? listboxId : undefined)
          .attr(
            "aria-activedescendant",
            isOpen && active >= 0 && active < shown.length
              ? `${baseId}-option-${active}`
              : undefined
          )
          .attr("placeholder", options.placeholder)
          .attr("autocomplete", "off")
          .attr("spellcheck", "false")
          .value(value)
          .attr("data-combobox-input", "")
          .class(
            "w-full px-3 py-2 pr-9 text-base sm:text-sm rounded-lg border border-border bg-bg-secondary text-foreground placeholder:text-foreground-muted"
          )
          .on("click", ScheduleIslandMessage.ClickedCombobox({ id }))
          .on("input", ({ value: typed }) =>
            ScheduleIslandMessage.TypedCombobox({ id, value: typed })
          )
          .on("keydown", ({ key }) => comboKey(id, key, isOpen), {
            preventDefault: true,
          }),
        h.button
          .attr("type", "button")
          .attr("tabindex", "-1")
          .attr("aria-label", options.toggleLabel)
          .attr("aria-expanded", isOpen ? "true" : "false")
          .attr("data-combobox-toggle", "")
          .class(
            "absolute inset-y-0 right-0 flex items-center px-2.5 text-foreground-muted"
          )
          .on("click", ScheduleIslandMessage.ClickedComboboxToggle({ id }))
          .children(Icon(h, chevronUpDownMini, "size-4")),
        h.div
          .attr("data-combobox-popup", "")
          .attr("hidden", isOpen ? undefined : "")
          .class(
            "absolute left-0 right-0 top-full z-40 mt-1 overflow-hidden rounded-xl border border-border bg-bg-secondary shadow-xl"
          )
          .children(
            h.div
              .attr("data-combobox-scroller", "")
              .class("max-h-56 overflow-y-auto")
              .children(
                h.ul
                  .id(listboxId)
                  .attr("role", "listbox")
                  .attr("aria-multiselectable", "true")
                  .attr("aria-labelledby", `${baseId}-label`)
                  .attr("tabindex", "-1")
                  .attr("data-combobox-listbox", "")
                  .class("py-1")
                  .children(
                    isOpen
                      ? shown.map((choice, index) =>
                          OptionRow(h, {
                            active,
                            baseId,
                            choice,
                            id,
                            index,
                            isChosen: selected.includes(choice.value),
                          })
                        )
                      : []
                  )
              ),
            h.p
              .attr("aria-hidden", "true")
              .attr("hidden", shown.length > 0 ? "" : undefined)
              .attr("data-combobox-empty", "")
              .class("px-3 py-2 text-sm text-foreground-muted")
              .children(options.emptyText ?? "")
          )
      )
    );
};

const ComboGroup = (
  h: H,
  options: Readonly<{
    emptyText?: string;
    groupId?: string;
    hidden?: boolean;
    id: ComboboxId;
    label: string;
    placeholder: string;
    state: State;
    toggleLabel?: string;
  }>
) =>
  Group(h, {
    children: [
      FieldLabel(h, {
        forId: comboboxInputId(options.id),
        id: `${comboboxBaseId(options.id)}-label`,
        text: options.label,
      }),
      Combobox(h, options),
    ],
    extraClass: "grow",
    hidden: options.hidden,
    id: options.groupId,
  });

const selectChange = (id: SelectId) => (value: string) =>
  ScheduleIslandMessage.ChangedSelect({ id, value });

const TagFilters = (h: H, state: State) => {
  const { model, props, t } = state;

  return h.div
    .id("tag-filters")
    .class("contents")
    .children(
      props.choices.tagFields.map((field) =>
        Group(h, {
          children: [
            FieldLabel(h, {
              forId: `tag-filter-${field.slug}`,
              text: field.name,
            }),
            h.select
              .key(field.slug)
              .id(`tag-filter-${field.slug}`)
              .attr("data-category", field.slug)
              .class(SELECT_CLASS, "tag-filter")
              .value(
                model.filters.tags.find((tag) => tag.slug === field.slug)
                  ?.value ?? ""
              )
              .on("change", ({ value }) =>
                ScheduleIslandMessage.ChangedTag({ slug: field.slug, value })
              )
              .children(
                h.option
                  .key("")
                  .attr("value", "")
                  .children(`${t.t("All")} ${field.name}`),
                ...field.options.map((option) =>
                  h.option
                    .key(option)
                    .attr("value", option)
                    .selected(
                      model.filters.tags.some(
                        (tag) => tag.slug === field.slug && tag.value === option
                      )
                    )
                    .children(option)
                )
              ),
          ],
          extraClass: "grow",
        })
      )
    );
};

const AgeFilters = (h: H, state: State) => {
  const { model, props, t } = state;

  return h.div.class("flex gap-3").children(
    Group(h, {
      children: [
        FieldLabel(h, { forId: "age-filter", text: t.t("Participant age") }),
        h.input
          .attr("type", "number")
          .attr("name", "age")
          .id("age-filter")
          .attr("min", "0")
          .attr("max", "99")
          .value(model.filters.age)
          .class(SELECT_CLASS)
          .on("input", ({ value }) =>
            ScheduleIslandMessage.ChangedAge({ value })
          ),
      ],
      extraClass: "grow",
    }),
    Group(h, {
      children: [
        FieldLabel(h, { forId: "min-age-filter", text: t.t("Age from") }),
        SelectControl(h, {
          id: "min-age-filter",
          name: "age-min",
          onChange: selectChange("ageMin"),
          options: [
            { label: t.t("Any age"), value: "" },
            ...props.choices.minAges.map((age) => ({
              label: `${age}+`,
              value: String(age),
            })),
          ],
          value: model.filters.ageMin,
        }),
      ],
      extraClass: "grow",
      hidden: props.choices.minAgesDistinct < 2,
      id: "min-age-filter-group",
    })
  );
};

const DayHourFilters = (h: H, state: State) => {
  const { model, props, t } = state;
  const { choices } = props;

  return h.div
    .id("day-hour-filter-group")
    .class(
      "flex gap-3 grow",
      choices.days.length < 2 && choices.hours.length < 2 && "hidden"
    )
    .children(
      Group(h, {
        children: [
          FieldLabel(h, { forId: "day-filter", text: t.t("Day") }),
          SelectControl(h, {
            id: "day-filter",
            onChange: selectChange("day"),
            options: [{ label: t.t("All days"), value: "" }, ...choices.days],
            value: model.filters.day,
          }),
        ],
        extraClass: "grow",
        hidden: choices.days.length < 2,
        id: "day-filter-group",
      }),
      Group(h, {
        children: [
          FieldLabel(h, { forId: "hour-filter", text: t.t("Hour") }),
          SelectControl(h, {
            id: "hour-filter",
            onChange: selectChange("hour"),
            options: [
              { label: t.t("All hours"), value: "" },
              ...choices.hours.map((hour) => ({ label: hour, value: hour })),
            ],
            value: model.filters.hour,
          }),
        ],
        extraClass: "grow",
        hidden: choices.hours.length < 2,
        id: "hour-filter-group",
      })
    );
};

const PanelBody = (h: H, state: State) => {
  const { model, props, t } = state;
  const { choices } = props;

  return h.div
    .class(
      "filter-panel-body flex flex-wrap gap-3 grow pt-3.5 max-[30rem]:flex-auto max-[30rem]:min-h-0 max-[30rem]:overflow-y-auto max-[30rem]:overscroll-contain max-[30rem]:px-6 max-[30rem]:py-4"
    )
    .children(
      h.div.class("w-full flex flex-wrap gap-2").children(
        props.hasEnrollableSessions &&
          FlagToggle(h, {
            checked: model.filters.enrollment,
            domId: "enrollment-filter",
            id: "enrollment",
            label: t.t("Only with enrollment"),
          }),
        FlagToggle(h, {
          checked: model.filters.hideEnded,
          domId: "hide-ended-filter",
          id: "hideEnded",
          label: t.t("Hide ended"),
        })
      ),
      Group(h, {
        children: [
          FieldLabel(h, { forId: "status-filter", text: t.t("Status") }),
          SelectControl(h, {
            id: "status-filter",
            onChange: selectChange("status"),
            options: [
              { label: t.t("All statuses"), value: "" },
              ...statusValues({ showBookmarked: props.showBookmarked }).map(
                (value) => ({ label: statusLabel(value, t), value })
              ),
            ],
            value: model.filters.status,
          }),
        ],
      }),
      ComboGroup(h, {
        groupId: "space-filter-group",
        hidden:
          choices.spaces.filter((space) => !space.value.startsWith("venue:"))
            .length < 2,
        id: "space",
        label: t.t("Location"),
        placeholder: t.t("Search locations…"),
        state,
      }),
      AgeFilters(h, state),
      DayHourFilters(h, state),
      choices.tracks.length > 0 &&
        ComboGroup(h, {
          id: "track",
          label: t.t("Track"),
          placeholder: t.t("Search tracks…"),
          state,
        }),
      choices.categories.length > 0 &&
        ComboGroup(h, {
          id: "category",
          label: t.tc("participant filter", "Category"),
          placeholder: t.tc("participant filter", "Search categories…"),
          state,
        }),
      TagFilters(h, state),
      ComboGroup(h, {
        emptyText: t.t("No host matches your search."),
        groupId: "host-filter-group",
        hidden: choices.hosts.length < 2,
        id: "host",
        label: t.t("Host"),
        placeholder: t.t("Search hosts…"),
        state,
        toggleLabel: t.t("Show hosts"),
      })
    );
};

const FocusGuard = (h: H, selector: string) =>
  h.span
    .attr("tabindex", "0")
    .class("sr-only")
    .attr("aria-hidden", "true")
    .on("focus", ScheduleIslandMessage.FocusedGuard({ selector }));

const FilterPanel = (h: H, state: State) => {
  const { model, t } = state;
  const isDialog = model.isNarrow && model.isPanelOpen;

  return h.div
    .id("filter-panel")
    .class("filter-panel", model.isPanelOpen && "is-open")
    .attr("role", isDialog ? "dialog" : undefined)
    .attr("aria-modal", isDialog ? "true" : undefined)
    .attr("aria-labelledby", isDialog ? "filter-sheet-title" : undefined)
    .children(
      isDialog && FocusGuard(h, "#filter-apply"),
      h.div
        .class(
          "filter-sheet-header items-center justify-between gap-3 px-6 py-4 border-b border-border"
        )
        .children(
          h.h2
            .id("filter-sheet-title")
            .class(LABEL_CLASS)
            .children(t.t("Filters")),
          h.button
            .attr("type", "button")
            .id("filter-close")
            .class("icon-btn")
            .attr("aria-label", t.t("Close filters"))
            .on("click", ScheduleIslandMessage.ClickedCloseFilters())
            .children(Icon(h, xMarkMini, "w-5 h-5"))
        ),
      PanelBody(h, state),
      h.div
        .class("filter-sheet-footer px-6 py-4 border-t border-border")
        .children(
          h.button
            .attr("type", "button")
            .id("filter-apply")
            .class("btn btn-primary px-4 py-2 text-sm")
            .on("click", ScheduleIslandMessage.ClickedApplyFilters())
            .children(h.span.class("btn-label").children(t.t("Apply filters")))
        ),
      isDialog && FocusGuard(h, "#filter-close")
    );
};

const ViewTab = (
  h: H,
  options: Readonly<{
    current: ScheduleView;
    glyph: typeof listBulletMini;
    label: string;
    slug: string;
    view: ScheduleView;
  }>
) => {
  const base = `/event/${options.slug}/`;

  return h.a
    .key(options.view)
    .class(
      "flex items-center gap-1.5 rounded-xl px-3 py-1.5 sm:py-2 text-sm font-semibold whitespace-nowrap text-foreground-muted transition-colors hover:text-foreground aria-selected:bg-bg-secondary aria-selected:text-foreground aria-selected:shadow-sm"
    )
    .attr("role", "tab")
    .attr("href", options.view === "rooms" ? `${base}?view=rooms` : base)
    .attr("aria-selected", options.current === options.view ? "true" : "false")
    .attr("data-tab", options.view)
    .children(
      Icon(h, options.glyph, "w-4 h-4"),
      h.span.class("sr-only sm:not-sr-only").children(options.label)
    );
};

const ViewTabs = (h: H, state: State) =>
  state.props.isCompact &&
  h.div.class("flex").children(
    h.nav
      .class(
        "inline-flex items-stretch gap-0.5 rounded-2xl border border-border bg-bg-tertiary p-1"
      )
      .attr("role", "tablist")
      .attr("aria-label", state.t.t("Schedule view"))
      .children(
        ViewTab(h, {
          current: state.model.view,
          glyph: listBulletMini,
          label: state.t.t("List"),
          slug: state.props.slug,
          view: "list",
        }),
        ViewTab(h, {
          current: state.model.view,
          glyph: tableCellsMini,
          label: state.t.t("Rooms"),
          slug: state.props.slug,
          view: "rooms",
        })
      )
  );

const Chips = (h: H, state: State) => {
  const { t } = state;

  const chips = activeChips({
    choices: state.props.choices,
    filters: state.model.filters,
    translator: t,
  });

  return h.div
    .id("active-filter-chips")
    .class("filter-chips-bar", chips.length > 0 && "has-chips")
    .children(
      h.div.class("overflow-hidden").children(
        h.div
          .class("filter-chips-bar-inner")
          .attr("data-filter-chips-inner", "")
          .children(
            chips.length > 0 && [
              ...chips.map(({ chip, label }) =>
                h.span
                  .key(`${chip._tag}-${label}`)
                  .class("filter-chip")
                  .children(
                    label,
                    h.button
                      .attr("type", "button")
                      .attr("aria-label", `${t.t("Remove filter")}: ${label}`)
                      .on(
                        "click",
                        ScheduleIslandMessage.ClickedRemoveChip({ chip })
                      )
                      .children("×")
                  )
              ),
              h.button
                .attr("type", "button")
                .key("clear-all")
                .class("filter-chips-clear")
                .on("click", ScheduleIslandMessage.ClickedClearAll())
                .children(t.t("Clear all")),
            ]
          )
      )
    );
};

export const FilterToolbar = (h: H, state: State) => {
  const { t } = state;
  const placeholder = t.t("Search by name or text...");

  const count = activeChips({
    choices: state.props.choices,
    filters: state.model.filters,
    translator: t,
  }).length;

  return h.div.class("mb-3 print:hidden").children(
    h.div.class("flex gap-1 sm:gap-2 items-stretch").children(
      h.div.class("relative flex-1").children(
        h.span
          .class(
            "absolute left-3.5 top-1/2 -translate-y-1/2 text-foreground-muted"
          )
          .children(Icon(h, magnifyingGlassMini, "w-5 h-5")),
        h.input
          .attr("type", "text")
          .class(
            "filter-input w-full pl-11 pr-4 py-2.5 sm:py-3 rounded-2xl border border-border text-sm font-medium bg-bg-secondary text-foreground placeholder:text-foreground-muted placeholder:font-normal transition-[border-color,box-shadow] duration-150"
          )
          .id("session-filter")
          .attr("placeholder", placeholder)
          .attr("aria-label", placeholder)
          .attr("autocomplete", "off")
          .value(state.model.filters.q)
          .on("input", ({ value }) =>
            ScheduleIslandMessage.ChangedSearch({ value })
          )
      ),
      h.div.class("filters-popover-wrapper relative overflow-visible").children(
        h.button
          .attr("type", "button")
          .class(
            "filter-toggle filter-toggle-anchor inline-flex h-full items-center gap-2 p-2.5 sm:p-3 rounded-2xl text-sm font-semibold border border-border whitespace-nowrap cursor-pointer bg-bg-secondary text-foreground-muted transition-[color,background-color,border-color,box-shadow] duration-150"
          )
          .id("filter-toggle")
          .attr("aria-expanded", state.model.isPanelOpen ? "true" : "false")
          .attr("aria-controls", "filter-panel")
          .attr("aria-label", t.t("Filters"))
          .on("click", ScheduleIslandMessage.ClickedFiltersToggle())
          .children(
            h.span.class("hidden sm:inline").children(t.t("Filters")),
            Icon(h, adjustmentsHorizontalMini, "w-5 h-5"),
            h.span
              .id("active-filter-count")
              .class(
                cx(
                  "filter-badge hidden min-w-5 h-5 px-1.5 rounded-full text-[0.6875rem] font-bold leading-5 text-center bg-primary text-white",
                  count > 0 && "is-visible"
                )
              )
              .children(count > 0 && String(count))
          ),
        FilterPanel(h, state),
        h.div
          .class("filter-sheet-backdrop")
          .attr("data-filter-backdrop", "")
          .on("click", ScheduleIslandMessage.ClickedCloseFilters())
      ),
      ViewTabs(h, state)
    ),
    Chips(h, state)
  );
};

export const NoResults = (
  h: H,
  options: Readonly<{ isShown: boolean; t: Translator }>
) =>
  h.div
    .id("filter-no-results")
    .class("text-center py-12 px-4 text-foreground-muted")
    .attr("hidden", options.isShown ? undefined : "")
    .children(
      Icon(h, funnelOutline, "w-8 h-8 mx-auto mb-2"),
      h.p
        .class("font-medium")
        .children(options.t.t("No sessions match your filters")),
      h.button
        .attr("type", "button")
        .id("clear-filters-from-no-results")
        .class("text-sm mt-2 font-semibold text-primary")
        .on("click", ScheduleIslandMessage.ClickedClearAll())
        .children(options.t.t("Clear all filters"))
    );
