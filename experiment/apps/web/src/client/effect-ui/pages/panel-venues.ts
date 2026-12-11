import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import { Locale, translator } from "../../../ui/i18n.js";
import {
  clipboardDocumentOutline,
  ellipsisHorizontalOutline,
  mapPinOutline,
  pencilSquareOutline,
  plusOutline,
  rectangleGroupOutline,
  square3Stack3dOutline,
  trashOutline,
} from "../../../ui/icons.js";
import type { PanelCurrentEvent } from "../../panel/chrome.js";
import { eventPath } from "../../panel/chrome.js";
import { errorsFor } from "../../panel/errors.js";
import type {
  SpaceCopyFlags,
  SpaceFormFlags,
  SpaceNodeRow,
} from "../../panel/venues/flags.js";
import { VenuesFlags } from "../../panel/venues/flags.js";
import { LinkButton } from "../kit/button.js";
import { CsrfField, inputLook, labelLook, selectLook } from "../kit/form.js";
import { Icon } from "../kit/icon.js";
import { DisclosureMenu } from "../kit/menu.js";
import {
  ConfirmButton,
  EmptyCard,
  InfoPopover,
  PillList,
} from "../kit/panel.js";
import { TabShell } from "../kit/tabs.js";
import { Textarea } from "../kit/textarea.js";
import { IslandSlot } from "../shell/islands.js";
import type { PanelPageView } from "./panel-view.js";

const ROW_ACTION =
  "icon-btn icon-btn-clear text-foreground-muted group-hover:text-foreground-secondary group-focus-within:text-foreground-secondary hover:text-foreground";

const MENU_ITEM =
  "flex w-full items-center px-4 py-2 text-sm text-foreground-secondary hover:bg-bg-tertiary";

const NewSpace = <M>(h: Html.H<M>, slug: string, t: Translator) =>
  LinkButton(h, {
    href: eventPath(slug, "venues/create/"),
    icon: plusOutline,
    text: t.t("New top-level space"),
  });

export const venuesView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: VenuesFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, flags, t } = options;
  const venues = eventPath(event.slug, "venues/");

  return {
    content: [
      TabShell(h, {
        body: [
          flags.nodes.length === 0
            ? EmptyCard(h, [
                h.p
                  .class("text-foreground-muted mb-4")
                  .children(
                    t.t(
                      "No spaces yet. Add a single room, or nest spaces to map a larger venue."
                    )
                  ),
                NewSpace(h, event.slug, t),
              ])
            : IslandSlot(h, "space-tree"),
        ],
        tabs: [
          {
            active: true,
            href: venues,
            key: "layout",
            label: t.t("Physical layout"),
          },
          {
            active: false,
            href: `${venues}?view=programme`,
            key: "programme",
            label: t.t("Programme order"),
          },
        ],
      }),
      IslandSlot(h, "panel-confirm"),
    ],
    header: {
      actions: NewSpace(h, event.slug, t),
      adornment: InfoPopover(h, {
        body: t.t(
          "Build the physical hierarchy here, from buildings and floors down to rooms. Use Programme order to arrange scheduled rooms independently for participants and timetables."
        ),
        title: t.t("What are venues?"),
      }),
      subtitle: [`${event.name} · ${t.t("Physical layout")}`],
      title: t.t("Venues"),
    },
  };
};

type Toggle<M> = (id: number, isOpen: boolean) => M;

const SpaceMenu = <M>(
  h: Html.H<M>,
  options: Readonly<{
    canCopy: boolean;
    csrfToken: string;
    eventSlug: string;
    isOpen: boolean;
    node: SpaceNodeRow;
    t: Translator;
    toggle: Toggle<M>;
  }>
) => {
  const { eventSlug, node, t } = options;
  const venues = eventPath(eventSlug, "venues/");
  const target = String(node.id);

  return DisclosureMenu(h, {
    id: `space-menu-${target}`,
    isOpen: options.isOpen,
    onToggle: (isOpen) => options.toggle(node.id, isOpen),
    panel: h.div
      .class(
        "absolute right-0 z-10 mt-2 w-44 rounded-lg border border-border bg-bg-secondary shadow-lg"
      )
      .children(
        h.form
          .attrs({
            action: eventPath(eventSlug, `venues/${target}/do/duplicate`),
            method: "post",
          })
          .children(
            CsrfField(h, options.csrfToken),
            h.button
              .attr("type", "submit")
              .class(`${MENU_ITEM} rounded-t-lg`)
              .children(t.t("Duplicate"))
          ),
        options.canCopy &&
          h.a
            .attr("href", eventPath(eventSlug, `venues/${target}/do/copy`))
            .class(MENU_ITEM)
            .children(
              Icon(h, clipboardDocumentOutline, "mr-2 w-4 h-4"),
              t.t("Copy to event")
            ),
        h.hr.class("my-1"),
        node.undeletable
          ? h.p
              .class(
                "flex items-center px-4 py-2 text-sm text-foreground-muted"
              )
              .children(
                Icon(h, trashOutline, "mr-2 w-4 h-4 opacity-60"),
                t.t("Has scheduled sessions")
              )
          : ConfirmButton(h, {
              class:
                "flex w-full items-center rounded-b-lg px-4 py-2 text-sm text-danger hover:bg-danger-bg",
              confirmLabel: t.t("Confirm"),
              eventSlug,
              kind: "delete-space",
              label: t.t("Delete"),
              message: t.t("Delete this space and everything inside it?"),
              next: venues,
              target,
            })
      ),
    panelClass: "",
    trigger: Icon(h, ellipsisHorizontalOutline, "w-4 h-4"),
    triggerClass: ROW_ACTION,
    triggerLabel: t
      .t("More actions for %(name)s")
      .replace("%(name)s", node.name),
  });
};

const named = (t: Translator, msgid: string, name: string) =>
  t.t(msgid).replace("%(name)s", name);

const AddInside = <M>(
  h: Html.H<M>,
  options: Readonly<{ eventSlug: string; node: SpaceNodeRow; t: Translator }>
) => {
  const { eventSlug, node, t } = options;
  const label = named(t, "Add a space inside %(name)s", node.name);

  if (node.acceptsChildren) {
    return h.a
      .attrs({
        "aria-label": label,
        href: eventPath(eventSlug, `venues/${String(node.id)}/create/`),
      })
      .class(ROW_ACTION)
      .children(Icon(h, plusOutline, "w-4 h-4"));
  }

  const reason = t.t(
    "A space holding a scheduled session cannot contain other spaces."
  );

  const reasonId = `no-children-${String(node.id)}`;

  return [
    h.button
      .attrs({
        "aria-describedby": reasonId,
        "aria-disabled": "true",
        "aria-label": label,
        title: reason,
        type: "button",
      })
      .class(ROW_ACTION)
      .children(Icon(h, plusOutline, "w-4 h-4")),
    h.span.id(reasonId).class("sr-only").children(reason),
  ];
};

const SpaceRow = <M>(
  h: Html.H<M>,
  options: Readonly<{
    canCopy: boolean;
    csrfToken: string;
    eventSlug: string;
    isOpen: boolean;
    node: SpaceNodeRow;
    t: Translator;
    toggle: Toggle<M>;
  }>
) => {
  const { eventSlug, node, t } = options;

  return h.div
    .class(
      "group flex items-center justify-between gap-2 rounded-lg px-1.5 py-1 hover:bg-bg-tertiary"
    )
    .children(
      h.div.class("flex min-w-0 flex-1 items-center gap-2").children(
        node.isLeaf
          ? [
              Icon(h, square3Stack3dOutline, "w-4 h-4 shrink-0 text-success"),
              h.span.class("sr-only").children(t.t("Room")),
            ]
          : [
              Icon(h, rectangleGroupOutline, "w-4 h-4 shrink-0 text-info"),
              h.span.class("sr-only").children(t.t("Group")),
            ],
        h.div
          .class("flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1")
          .children(
            h.span
              .attr("title", node.name)
              .class("min-w-0 truncate font-medium text-foreground")
              .children(node.name),
            node.location !== "" &&
              h.span
                .attr("title", node.location)
                .class("max-w-full truncate text-xs text-foreground-muted")
                .children(
                  Icon(h, mapPinOutline, "mr-0.5 inline w-3 h-3"),
                  node.location
                ),
            node.isLeaf &&
              node.capacity !== null &&
              h.span
                .class(
                  "whitespace-nowrap text-xs tabular-nums text-foreground-muted"
                )
                .children(
                  t.n("%(counter)s seat", "%(counter)s seats", node.capacity, {
                    counter: node.capacity,
                  })
                ),
            node.trackNames.length > 0 &&
              PillList(h, { items: node.trackNames, t })
          )
      ),
      h.div.class("flex shrink-0 items-center").children(
        AddInside(h, { eventSlug, node, t }),
        h.a
          .attrs({
            "aria-label": named(t, "Edit %(name)s", node.name),
            href: eventPath(eventSlug, `venues/${String(node.id)}/edit/`),
          })
          .class(ROW_ACTION)
          .children(Icon(h, pencilSquareOutline, "w-4 h-4")),
        SpaceMenu(h, options)
      )
    );
};

const SpaceList = <M>(
  h: Html.H<M>,
  options: Readonly<{
    canCopy: boolean;
    csrfToken: string;
    eventSlug: string;
    nested: boolean;
    nodes: readonly SpaceNodeRow[];
    open: number | null;
    parentId: number | null;
    t: Translator;
    toggle: Toggle<M>;
  }>
): View.Content<M> =>
  h.ul
    .attrs({
      id: options.nested ? undefined : "space-root-list",
      role: "list",
    })
    .class(
      options.nested
        ? "relative ml-5 block pl-1 border-l border-border"
        : "block"
    )
    .children(
      options.nodes
        .filter((node) => node.parentId === options.parentId)
        .map((node) =>
          h.li
            .key(String(node.id))
            .attrs({ "data-space-id": String(node.id), "data-space-node": "" })
            .class("block")
            .children(
              SpaceRow(h, {
                ...options,
                isOpen: options.open === node.id,
                node,
              }),
              !node.isLeaf &&
                SpaceList(h, { ...options, nested: true, parentId: node.id })
            )
        )
    );

export const SpaceTreeMessage = UiSchema.TaggedEnum({
  Toggled: { id: Schema.Int, isOpen: Schema.Boolean },
});

export const SpaceTreeProps = Schema.Struct({
  ...VenuesFlags.fields,
  locale: Locale,
});

export const SpaceTreeIsland = Html.component({
  message: SpaceTreeMessage,
  model: Schema.Struct({ open: Schema.NullOr(Schema.Int) }),
  name: "SpaceTreeIsland",
  props: SpaceTreeProps,
}).make({
  init: () => ({ open: null }),
  update: {
    Toggled: ($, { id, isOpen }) => {
      if (isOpen) {
        return $.evolve({ open: id });
      }

      return $.evolve({ open: $.model.open === id ? null : $.model.open });
    },
  },
  view: (h, model) =>
    SpaceList(h, {
      canCopy: h.props.canCopy,
      csrfToken: h.props.csrfToken,
      eventSlug: h.props.eventSlug,
      nested: false,
      nodes: h.props.nodes,
      open: model.open,
      parentId: null,
      t: translator(h.props.locale),
      toggle: (id, isOpen) => SpaceTreeMessage.Toggled({ id, isOpen }),
    }),
});

const FormField = <M>(
  h: Html.H<M>,
  options: Readonly<{
    control: View.Content<M>;
    errors?: readonly string[];
    help?: string;
    id: string;
    label: string;
  }>
) => {
  const errors = options.errors ?? [];

  return h.div.class("flex flex-col gap-y-0.5").children(
    h.label
      .attr("for", options.id)
      .class(`${labelLook} mb-1`)
      .children(options.label),
    options.control,
    errors.length === 0 &&
      options.help !== undefined &&
      h.p
        .id(`${options.id}_help`)
        .class("text-xs mt-1 text-foreground-muted")
        .children(options.help),
    errors.map((error) =>
      h.p.key(error).class("text-xs mt-1 text-danger").children(error)
    )
  );
};

const FormAlerts = <M>(h: Html.H<M>, errors: readonly string[]) =>
  errors.map((error) =>
    h.div.key(error).class("alert alert-danger text-sm mb-4").children(error)
  );

const invalidAttr = (errors: readonly string[]) =>
  errors.length > 0 ? ("true" as const) : undefined;

const textInput = <M>(
  h: Html.H<M>,
  options: Readonly<{
    errors: readonly string[];
    name: string;
    required?: boolean;
    type?: string;
    value: string;
  }>
) =>
  h.input
    .id(`id_${options.name}`)
    .attrs({
      "aria-invalid": invalidAttr(options.errors),
      min: options.type === "number" ? "1" : undefined,
      name: options.name,
      required: options.required === true ? "" : undefined,
      type: options.type ?? "text",
      value: options.value,
    })
    .class(inputLook);

const FormButtons = <M>(
  h: Html.H<M>,
  options: Readonly<{ cancel: string; submit: string; t: Translator }>
) =>
  h.div.class("flex justify-end gap-2 border-t border-border pt-4").children(
    LinkButton(h, {
      href: options.cancel,
      text: options.t.t("Cancel"),
      variant: "secondary",
    }),
    h.button
      .attr("type", "submit")
      .class("btn btn-primary px-4 py-2 text-sm")
      .children(h.span.class("btn-label").children(options.submit))
  );

export const spaceFormView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: SpaceFormFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, flags, t } = options;
  const { values } = flags;
  const title = flags.editing ? t.t("Edit space") : t.t("New space");
  const errors = (name: string) => errorsFor(flags.errors, name, t);

  return {
    content: [
      h.div.class("panel-bleed").children(
        h.div.class("card card-body max-w-xl").children(
          h.form
            .attrs({ action: flags.action, method: "post" })
            .class("space-y-4")
            .children(
              CsrfField(h, flags.csrfToken),
              FormAlerts(h, errors("")),
              FormField(h, {
                control: textInput(h, {
                  errors: errors("name"),
                  name: "name",
                  required: true,
                  value: values.name,
                }),
                errors: errors("name"),
                id: "id_name",
                label: t.t("Name"),
              }),
              FormField(h, {
                control: textInput(h, {
                  errors: errors("capacity"),
                  name: "capacity",
                  type: "number",
                  value: values.capacity,
                }),
                errors: errors("capacity"),
                help: t.t(
                  "Set the number of seats for a room that holds sessions, at any level. Leave empty for a space that only groups other spaces."
                ),
                id: "id_capacity",
                label: t.t("Capacity"),
              }),
              FormField(h, {
                control: textInput(h, {
                  errors: errors("location"),
                  name: "location",
                  value: values.location,
                }),
                errors: errors("location"),
                help: t.t(
                  "Building address, room number, floor — structural details."
                ),
                id: "id_location",
                label: t.t("Location"),
              }),
              FormField(h, {
                control: Textarea(h, values.description)
                  .id("id_description")
                  .attrs({
                    "aria-invalid": invalidAttr(errors("description")),
                    name: "description",
                    rows: "3",
                  })
                  .class(`${inputLook} leading-relaxed`),
                errors: errors("description"),
                id: "id_description",
                label: t.t("Description"),
              }),
              flags.editing &&
                FormField(h, {
                  control: h.select
                    .id("id_parent")
                    .attrs({
                      "aria-invalid": invalidAttr(errors("parent")),
                      name: "parent",
                    })
                    .class(selectLook)
                    .children(
                      flags.parentChoices.map((choice) =>
                        h.option
                          .key(choice.value)
                          .attr("value", choice.value)
                          .selected(choice.value === values.parent)
                          .children(choice.label)
                      )
                    ),
                  errors: errors("parent"),
                  help: t.t(
                    "Move this space elsewhere, or choose Top level to flatten it."
                  ),
                  id: "id_parent",
                  label: t.t("Parent"),
                }),
              FormButtons(h, {
                cancel: eventPath(event.slug, "venues/"),
                submit: flags.editing ? t.t("Save") : t.t("Create space"),
                t,
              })
            )
        )
      ),
    ],
    header: {
      subtitle: [
        flags.parentName === ""
          ? event.name
          : `${event.name} · ${named(t, "inside %(name)s", flags.parentName)}`,
      ],
      title,
    },
  };
};

export const spaceCopyView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    flags: SpaceCopyFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, flags, t } = options;
  const targetErrors = errorsFor(flags.errors, "target_event", t);

  return {
    content: [
      h.div.class("panel-bleed").children(
        h.div.class("card card-body max-w-xl").children(
          h.form
            .attrs({ action: flags.action, method: "post" })
            .class("space-y-4")
            .children(
              CsrfField(h, flags.csrfToken),
              FormAlerts(h, errorsFor(flags.errors, "", t)),
              FormField(h, {
                control: h.select
                  .id("id_target_event")
                  .attrs({
                    "aria-invalid": invalidAttr(targetErrors),
                    name: "target_event",
                    required: "",
                  })
                  .class(selectLook)
                  .children(
                    flags.choices.map((choice) =>
                      h.option
                        .key(choice.value)
                        .attr("value", choice.value)
                        .selected(choice.value === flags.target)
                        .children(choice.label)
                    )
                  ),
                errors: targetErrors,
                id: "id_target_event",
                label: t.t("Target Event"),
              }),
              FormButtons(h, {
                cancel: eventPath(event.slug, "venues/"),
                submit: t.t("Copy"),
                t,
              })
            )
        )
      ),
    ],
    header: {
      subtitle: [`${event.name} · ${flags.spaceName}`],
      title: t.t("Copy space"),
    },
  };
};
