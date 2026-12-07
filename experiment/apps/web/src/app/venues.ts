import {
  CurrentSphere,
  EventStore,
  NotFound,
  SpaceId,
  SpaceStore,
} from "@zagrajmy/core";
import type { Event, Space } from "@zagrajmy/core";
import type { FormError } from "@zagrajmy/core/contracts";
import { formError } from "@zagrajmy/core/panel/form-error";
import { FormInvalid } from "@zagrajmy/core/panel/form-invalid";
import {
  copySpaceToEventHandler,
  createSpaceHandler,
  deleteSpaceHandler,
  duplicateSpaceHandler,
  loadSpaceTree,
  reorderSpacesHandler,
  reparentTargets,
  updateSpaceHandler,
} from "@zagrajmy/core/panel/venues";
import type { SpaceNode } from "@zagrajmy/core/panel/venues";
import { Effect, Option, Predicate, Schema } from "effect";
import type { View } from "effect/ui";

import { LinkButton } from "../client/effect-ui/kit/button.js";
import {
  CsrfField,
  inputLook,
  labelLook,
  selectLook,
} from "../client/effect-ui/kit/form.js";
import { Icon } from "../client/effect-ui/kit/icon.js";
import {
  EmptyCard,
  InfoPopover,
  PillList,
} from "../client/effect-ui/kit/panel.js";
import { TabShell } from "../client/effect-ui/kit/tabs.js";
import { Textarea } from "../client/effect-ui/kit/textarea.js";
import type { FlashNote } from "../server/flash.js";
import { UnreadableFormBody } from "../server/form-body.js";
import type { Translator } from "../ui/i18n.js";
import {
  mapPinOutline,
  pencilSquareOutline,
  plusOutline,
  rectangleGroupOutline,
  square3Stack3dOutline,
} from "../ui/icons.js";
import { Confirm } from "./confirm.island.js";
import { json, redirect } from "./page.js";
import type { H, Kit, Reply, Route } from "./page.js";
import { panelPage, panelRoute } from "./panel.js";
import type { PanelContext } from "./panel.js";
import { ROW_ACTION, SpaceMenu } from "./venues.island.js";

const VENUES = "/panel/event/:slug/venues/";

const listOf = (panel: PanelContext) =>
  `/panel/event/${panel.event.slug}/venues/`;

const named = (t: Translator, msgid: string, name: string) =>
  t.t(msgid).replace("%(name)s", name);

const back = (
  panel: PanelContext,
  level: FlashNote["level"],
  msgid: string,
  vars = {}
) =>
  redirect(listOf(panel), [
    { level, text: panel.context.translator.t(msgid, vars) },
  ]);

const field = (form: FormData, name: string) => {
  const value = form.get(name);

  return Predicate.isString(value) ? value : "";
};

const spaceInEvent = Effect.fn("Venues.spaceInEvent")(function* spaceInEvent(
  event: Event,
  raw: string
) {
  if (!/^\d+$/u.test(raw)) {
    return Option.none<Space>();
  }

  return yield* (yield* SpaceStore)
    .readInEvent({ eventId: event.id, id: SpaceId.make(Number(raw)) })
    .pipe(
      Effect.asSome,
      Effect.catchTag("NotFound", () => Effect.succeedNone)
    );
});

const otherEvents = Effect.fn("Venues.otherEvents")(function* otherEvents(
  event: Event
) {
  const sphere = yield* CurrentSphere;
  const events = yield* (yield* EventStore).listBySphere(sphere.id);

  return events.filter((candidate) => candidate.id !== event.id);
});

const SpaceRow = (
  h: H,
  node: SpaceNode,
  kit: Kit & { base: string; canCopy: boolean; csrfToken: string }
) => {
  const { space } = node;
  const { t } = kit;
  const id = String(space.id);
  const addLabel = named(t, "Add a space inside %(name)s", space.name);

  const reason = t.t(
    "A space holding a scheduled session cannot contain other spaces."
  );

  return h.div
    .class(
      "group flex items-center justify-between gap-2 rounded-lg px-1.5 py-1 hover:bg-bg-tertiary"
    )
    .children(
      h.div.class("flex min-w-0 flex-1 items-center gap-2").children(
        Icon(
          h,
          node.isLeaf ? square3Stack3dOutline : rectangleGroupOutline,
          `w-4 h-4 shrink-0 ${node.isLeaf ? "text-success" : "text-info"}`
        ),
        h.span
          .class("sr-only")
          .children(node.isLeaf ? t.t("Room") : t.t("Group")),
        h.div
          .class("flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1")
          .children(
            h.span
              .attr("title", space.name)
              .class("min-w-0 truncate font-medium text-foreground")
              .children(space.name),
            space.location !== "" &&
              h.span
                .attr("title", space.location)
                .class("max-w-full truncate text-xs text-foreground-muted")
                .children(
                  Icon(h, mapPinOutline, "mr-0.5 inline w-3 h-3"),
                  space.location
                ),
            node.isLeaf &&
              space.capacity !== null &&
              h.span
                .class(
                  "whitespace-nowrap text-xs tabular-nums text-foreground-muted"
                )
                .children(
                  t.n("%(counter)s seat", "%(counter)s seats", space.capacity, {
                    counter: space.capacity,
                  })
                ),
            node.trackNames.length > 0 &&
              PillList(h, { items: node.trackNames, t })
          )
      ),
      h.div.class("flex shrink-0 items-center").children(
        node.acceptsChildren
          ? h.a
              .attrs({
                "aria-label": addLabel,
                href: `${kit.base}${id}/create/`,
              })
              .class(ROW_ACTION)
              .children(Icon(h, plusOutline, "w-4 h-4"))
          : [
              h.button
                .attrs({
                  "aria-describedby": `no-children-${id}`,
                  "aria-disabled": "true",
                  "aria-label": addLabel,
                  title: reason,
                  type: "button",
                })
                .class(ROW_ACTION)
                .children(Icon(h, plusOutline, "w-4 h-4")),
              h.span.id(`no-children-${id}`).class("sr-only").children(reason),
            ],
        h.a
          .attrs({
            "aria-label": named(t, "Edit %(name)s", space.name),
            href: `${kit.base}${id}/edit/`,
          })
          .class(ROW_ACTION)
          .children(Icon(h, pencilSquareOutline, "w-4 h-4")),
        kit.mount({
          component: SpaceMenu,
          name: "SpaceMenu",
          from: "venues",
          key: id,
          props: {
            base: kit.base,
            canCopy: kit.canCopy,
            csrfToken: kit.csrfToken,
            id: space.id,
            locale: t.locale,
            name: space.name,
            undeletable: node.undeletable,
          },
        })
      )
    );
};

const SpaceList = (
  h: H,
  nodes: readonly SpaceNode[],
  kit: Kit & {
    base: string;
    canCopy: boolean;
    csrfToken: string;
    nested: boolean;
  }
): View.Content<never> =>
  h.ul
    .attrs({ id: kit.nested ? undefined : "space-root-list", role: "list" })
    .class(
      kit.nested ? "relative ml-5 block pl-1 border-l border-border" : "block"
    )
    .children(
      nodes.map((node) =>
        h.li
          .attrs({
            "data-space-id": String(node.space.id),
            "data-space-node": "",
          })
          .class("block")
          .children(
            SpaceRow(h, node, kit),
            node.children.length > 0 &&
              SpaceList(h, node.children, { ...kit, nested: true })
          )
      )
    );

const NewSpace = (h: H, panel: PanelContext, { t }: Kit) =>
  LinkButton(h, {
    href: `${listOf(panel)}create/`,
    icon: plusOutline,
    text: t.t("New top-level space"),
  });

const list = panelRoute({
  method: "GET",
  nav: "venues",
  path: VENUES,
  respond: (panel) =>
    Effect.gen(function* venues() {
      const { tree } = yield* loadSpaceTree(panel.event.id);
      const canCopy = (yield* otherEvents(panel.event)).length > 0;
      const base = listOf(panel);

      return panelPage(
        panel,
        panel.context.translator.t("Venues"),
        (h, kit) => ({
          content: [
            TabShell(h, {
              body: [
                tree.length === 0
                  ? EmptyCard(h, [
                      h.p
                        .class("text-foreground-muted mb-4")
                        .children(
                          kit.t.t(
                            "No spaces yet. Add a single room, or nest spaces to map a larger venue."
                          )
                        ),
                      NewSpace(h, panel, kit),
                    ])
                  : SpaceList(h, tree, {
                      ...kit,
                      base,
                      canCopy,
                      csrfToken: panel.csrfToken,
                      nested: false,
                    }),
              ],
              tabs: [
                {
                  active: true,
                  href: base,
                  key: "layout",
                  label: kit.t.t("Physical layout"),
                },
                {
                  active: false,
                  href: `${base}?view=programme`,
                  key: "programme",
                  label: kit.t.t("Programme order"),
                },
              ],
            }),
            kit.mount({
              component: Confirm,
              name: "Confirm",
              from: "confirm",
              key: "page",
              props: { locale: kit.t.locale },
            }),
          ],
          header: {
            actions: NewSpace(h, panel, kit),
            adornment: InfoPopover(h, {
              body: kit.t.t(
                "Build the physical hierarchy here, from buildings and floors down to rooms. Use Programme order to arrange scheduled rooms independently for participants and timetables."
              ),
              title: kit.t.t("What are venues?"),
            }),
            subtitle: [`${panel.event.name} · ${kit.t.t("Physical layout")}`],
            title: kit.t.t("Venues"),
          },
        })
      );
    }),
});

type Values = Readonly<
  Record<"capacity" | "description" | "location" | "name" | "parent", string>
>;

type Choice = Readonly<{ label: string; value: string }>;

type SpaceForm = Readonly<{
  errors: readonly FormError[];
  parentChoices: readonly Choice[];
  parentName: string;
  space: Option.Option<Space>;
  values: Values;
}>;

const emptyValues: Values = {
  capacity: "",
  description: "",
  location: "",
  name: "",
  parent: "",
};

const valuesOf = (space: Space): Values => ({
  capacity: space.capacity === null ? "" : String(space.capacity),
  description: space.description,
  location: space.location,
  name: space.name,
  parent: space.parentId === null ? "" : String(space.parentId),
});

const postedValues = (form: FormData): Values => ({
  capacity: field(form, "capacity"),
  description: field(form, "description"),
  location: field(form, "location"),
  name: field(form, "name"),
  parent: field(form, "parent"),
});

const FormField = (
  h: H,
  options: Readonly<{
    control: View.Content<never>;
    errors: readonly string[];
    help?: string;
    id: string;
    label: string;
  }>
) =>
  h.div.class("flex flex-col gap-y-0.5").children(
    h.label
      .attr("for", options.id)
      .class(`${labelLook} mb-1`)
      .children(options.label),
    options.control,
    options.errors.length === 0 &&
      options.help !== undefined &&
      h.p
        .id(`${options.id}_help`)
        .class("text-xs mt-1 text-foreground-muted")
        .children(options.help),
    options.errors.map((error) =>
      h.p.class("text-xs mt-1 text-danger").children(error)
    )
  );

const invalid = (errors: readonly string[]) =>
  errors.length > 0 ? ("true" as const) : undefined;

const Select = (
  h: H,
  options: Readonly<{
    choices: readonly Choice[];
    errors: readonly string[];
    name: string;
    value: string;
  }>
) =>
  h.select
    .id(`id_${options.name}`)
    .attrs({
      "aria-invalid": invalid(options.errors),
      name: options.name,
      required: "",
    })
    .class(selectLook)
    .children(
      options.choices.map((choice) =>
        h.option
          .attr("value", choice.value)
          .selected(choice.value === options.value)
          .children(choice.label)
      )
    );

const FormCard = (
  h: H,
  options: Readonly<{
    cancel: string;
    children: View.Children<never, never>;
    csrfToken: string;
    errors: readonly string[];
    submit: string;
    t: Translator;
  }>
) =>
  h.div.class("panel-bleed").children(
    h.div.class("card card-body max-w-xl").children(
      h.form
        .attr("method", "post")
        .class("space-y-4")
        .children(
          CsrfField(h, options.csrfToken),
          options.errors.map((error) =>
            h.div.class("alert alert-danger text-sm mb-4").children(error)
          ),
          options.children,
          h.div
            .class("flex justify-end gap-2 border-t border-border pt-4")
            .children(
              LinkButton(h, {
                href: options.cancel,
                text: options.t.t("Cancel"),
                variant: "secondary",
              }),
              h.button
                .attr("type", "submit")
                .class("btn btn-primary px-4 py-2 text-sm")
                .children(h.span.class("btn-label").children(options.submit))
            )
        )
    )
  );

const showForm = (panel: PanelContext, form: SpaceForm) => {
  const { t } = panel.context.translator;
  const editing = Option.isSome(form.space);
  const title = editing ? t("Edit space") : t("New space");

  return panelPage(panel, title, (h, kit) => {
    const errors = (name: string) =>
      form.errors.flatMap((entry) =>
        entry.field === name ? [kit.t.t(entry.msgid, entry.vars)] : []
      );

    const input = (name: keyof Values, type = "text") =>
      h.input
        .id(`id_${name}`)
        .attrs({
          "aria-invalid": invalid(errors(name)),
          min: type === "number" ? "1" : undefined,
          name,
          required: name === "name" ? "" : undefined,
          type,
          value: form.values[name],
        })
        .class(inputLook);

    return {
      content: [
        FormCard(h, {
          cancel: listOf(panel),
          children: [
            FormField(h, {
              control: input("name"),
              errors: errors("name"),
              id: "id_name",
              label: t("Name"),
            }),
            FormField(h, {
              control: input("capacity", "number"),
              errors: errors("capacity"),
              help: t(
                "Set the number of seats for a room that holds sessions, at any level. Leave empty for a space that only groups other spaces."
              ),
              id: "id_capacity",
              label: t("Capacity"),
            }),
            FormField(h, {
              control: input("location"),
              errors: errors("location"),
              help: t(
                "Building address, room number, floor — structural details."
              ),
              id: "id_location",
              label: t("Location"),
            }),
            FormField(h, {
              control: Textarea(h, form.values.description)
                .id("id_description")
                .attrs({
                  "aria-invalid": invalid(errors("description")),
                  name: "description",
                  rows: "3",
                })
                .class(`${inputLook} leading-relaxed`),
              errors: errors("description"),
              id: "id_description",
              label: t("Description"),
            }),
            editing &&
              FormField(h, {
                control: Select(h, {
                  choices: form.parentChoices,
                  errors: errors("parent"),
                  name: "parent",
                  value: form.values.parent,
                }),
                errors: errors("parent"),
                help: t(
                  "Move this space elsewhere, or choose Top level to flatten it."
                ),
                id: "id_parent",
                label: t("Parent"),
              }),
          ],
          csrfToken: panel.csrfToken,
          errors: errors(""),
          submit: editing ? t("Save") : t("Create space"),
          t: kit.t,
        }),
      ],
      header: {
        subtitle: [
          form.parentName === ""
            ? panel.event.name
            : `${panel.event.name} · ${named(kit.t, "inside %(name)s", form.parentName)}`,
        ],
        title,
      },
    };
  });
};

const parentChoices = (panel: PanelContext, space: Space) =>
  Effect.map(loadSpaceTree(panel.event.id), ({ tree }) => [
    { label: panel.context.translator.t("Top level"), value: "" },
    ...reparentTargets(tree, space.id).map((target) => ({
      label: target.path,
      value: String(target.id),
    })),
  ]);

const submit = <A, E, R>(
  panel: PanelContext,
  options: Readonly<{
    invalid: (errors: readonly FormError[]) => Reply;
    run: Effect.Effect<A, E, R>;
    success: string;
  }>
) =>
  options.run.pipe(
    Effect.as(back(panel, "success", options.success)),
    Effect.catchIf(Schema.is(FormInvalid), (failure) =>
      Effect.succeed(options.invalid(failure.errors))
    ),
    Effect.catchIf(Schema.is(NotFound), () =>
      Effect.succeed(back(panel, "error", "Space not found."))
    )
  );

const formFor =
  (
    panel: PanelContext,
    form: FormData,
    base: Omit<SpaceForm, "errors" | "values">
  ) =>
  (errors: readonly FormError[]) =>
    showForm(panel, { ...base, errors, values: postedValues(form) });

const withSpace = <E, R>(
  panel: PanelContext,
  raw: string,
  then: (space: Space) => Effect.Effect<Reply, E, R>
) =>
  Effect.flatMap(spaceInEvent(panel.event, raw), (found) =>
    Option.match(found, {
      onNone: () => Effect.succeed(back(panel, "error", "Space not found.")),
      onSome: then,
    })
  );

const fieldsOf = (panel: PanelContext, form: FormData) => ({
  capacity: field(form, "capacity"),
  description: field(form, "description"),
  eventSlug: panel.event.slug,
  location: field(form, "location"),
  name: field(form, "name"),
});

const topLevel = {
  parentChoices: [],
  parentName: "",
  space: Option.none<Space>(),
};

const inside = (parent: Space) => ({ ...topLevel, parentName: parent.name });

const createTop = [
  panelRoute({
    method: "GET",
    nav: "venues",
    path: `${VENUES}create/`,
    respond: (panel) =>
      Effect.succeed(
        showForm(panel, { ...topLevel, errors: [], values: emptyValues })
      ),
  }),
  panelRoute({
    method: "POST",
    nav: "venues",
    path: `${VENUES}create/`,
    respond: (panel, _params, form) =>
      submit(panel, {
        invalid: formFor(panel, form, topLevel),
        run: createSpaceHandler({ ...fieldsOf(panel, form), parentId: null }),
        success: "Space created successfully.",
      }),
  }),
];

const createNested = [
  panelRoute({
    method: "GET",
    nav: "venues",
    path: `${VENUES}:space/create/`,
    respond: (panel, { space }) =>
      withSpace(panel, space, (parent) =>
        Effect.succeed(
          showForm(panel, {
            ...inside(parent),
            errors: [],
            values: emptyValues,
          })
        )
      ),
  }),
  panelRoute({
    method: "POST",
    nav: "venues",
    path: `${VENUES}:space/create/`,
    respond: (panel, { space }, form) =>
      withSpace(panel, space, (parent) =>
        submit(panel, {
          invalid: formFor(panel, form, inside(parent)),
          run: createSpaceHandler({
            ...fieldsOf(panel, form),
            parentId: parent.id,
          }),
          success: "Space created successfully.",
        })
      ),
  }),
];

const editing = (choices: readonly Choice[], space: Space) => ({
  parentChoices: choices,
  parentName: "",
  space: Option.some(space),
});

const edit = [
  panelRoute({
    method: "GET",
    nav: "venues",
    path: `${VENUES}:space/edit/`,
    respond: (panel, { space }) =>
      withSpace(panel, space, (found) =>
        Effect.map(parentChoices(panel, found), (choices) =>
          showForm(panel, {
            ...editing(choices, found),
            errors: [],
            values: valuesOf(found),
          })
        )
      ),
  }),
  panelRoute({
    method: "POST",
    nav: "venues",
    path: `${VENUES}:space/edit/`,
    respond: (panel, { space }, form) =>
      withSpace(panel, space, (found) =>
        Effect.flatMap(parentChoices(panel, found), (choices) =>
          submit(panel, {
            invalid: formFor(panel, form, editing(choices, found)),
            run: updateSpaceHandler({
              ...fieldsOf(panel, form),
              parent: field(form, "parent"),
              spaceId: found.id,
            }),
            success: "Space updated successfully.",
          })
        )
      ),
  }),
];

const INVALID_CHOICE =
  "Select a valid choice. %(value)s is not one of the available choices.";

type CopyForm = Readonly<{
  choices: readonly Choice[];
  errors: readonly FormError[];
  space: Space;
  target: string;
}>;

const showCopy = (panel: PanelContext, form: CopyForm) =>
  panelPage(panel, panel.context.translator.t("Copy space"), (h, { t }) => {
    const errors = (name: string) =>
      form.errors.flatMap((entry) =>
        entry.field === name ? [t.t(entry.msgid, entry.vars)] : []
      );

    return {
      content: [
        FormCard(h, {
          cancel: listOf(panel),
          children: [
            FormField(h, {
              control: Select(h, {
                choices: form.choices,
                errors: errors("target_event"),
                name: "target_event",
                value: form.target,
              }),
              errors: errors("target_event"),
              id: "id_target_event",
              label: t.t("Target Event"),
            }),
          ],
          csrfToken: panel.csrfToken,
          errors: errors(""),
          submit: t.t("Copy"),
          t,
        }),
      ],
      header: {
        subtitle: [`${panel.event.name} · ${form.space.name}`],
        title: t.t("Copy space"),
      },
    };
  });

const copyTarget = (raw: string): Effect.Effect<number, FormInvalid> => {
  if (raw === "") {
    return Effect.fail(
      new FormInvalid({
        errors: [formError("target_event", "This field is required.")],
      })
    );
  }

  return /^\d+$/u.test(raw)
    ? Effect.succeed(Number(raw))
    : Effect.fail(
        new FormInvalid({
          errors: [formError("target_event", INVALID_CHOICE, { value: raw })],
        })
      );
};

const withTargets = <E, R>(
  panel: PanelContext,
  raw: string,
  then: (space: Space, choices: readonly Choice[]) => Effect.Effect<Reply, E, R>
) =>
  withSpace(panel, raw, (space) =>
    Effect.flatMap(otherEvents(panel.event), (others) =>
      others.length === 0
        ? Effect.succeed(
            back(panel, "warning", "No other events available to copy to.")
          )
        : then(
            space,
            others.map((other) => ({
              label: other.name,
              value: String(other.id),
            }))
          )
    )
  );

const copy = [
  panelRoute({
    method: "GET",
    nav: "venues",
    path: `${VENUES}:space/do/copy`,
    respond: (panel, { space }) =>
      withTargets(panel, space, (found, choices) =>
        Effect.succeed(
          showCopy(panel, { choices, errors: [], space: found, target: "" })
        )
      ),
  }),
  panelRoute({
    method: "POST",
    nav: "venues",
    path: `${VENUES}:space/do/copy`,
    respond: (panel, { space }, form) =>
      withTargets(panel, space, (found, choices) => {
        const target = field(form, "target_event");

        const again = (errors: readonly FormError[]) =>
          showCopy(panel, { choices, errors, space: found, target });

        return copyTarget(target).pipe(
          Effect.flatMap((targetEventId) =>
            copySpaceToEventHandler({
              eventSlug: panel.event.slug,
              spaceId: found.id,
              targetEventId,
            })
          ),
          Effect.map(({ eventName }) =>
            back(panel, "success", "Space copied to %(event)s successfully.", {
              event: eventName,
            })
          ),
          Effect.catchTags({
            FormInvalid: (failed) => Effect.succeed(again(failed.errors)),
            NotFound: (missing) =>
              Effect.succeed(
                missing.entity === "Event" && missing.key === target
                  ? again([
                      formError("target_event", INVALID_CHOICE, {
                        value: target,
                      }),
                    ])
                  : back(
                      panel,
                      "error",
                      missing.entity === "Event"
                        ? "Event not found."
                        : "Space not found."
                    )
              ),
          })
        );
      }),
  }),
];

const action = (verb: "delete" | "duplicate", success: string) =>
  panelRoute({
    method: "POST",
    nav: "venues",
    path: `${VENUES}:space/${verb}/`,
    respond: (panel, { space }) =>
      withSpace(panel, space, (found) => {
        const ref = { eventSlug: panel.event.slug, spaceId: found.id };

        return submit(panel, {
          invalid: (errors) =>
            redirect(
              listOf(panel),
              errors.map((error) => ({
                level: "error",
                text: panel.context.translator.t(error.msgid, error.vars),
              }))
            ),
          run:
            verb === "delete"
              ? deleteSpaceHandler(ref)
              : duplicateSpaceHandler(ref),
          success,
        });
      }),
  });

const ReorderBody = Schema.Struct({
  parent_pk: Schema.NullOr(Schema.Int),
  space_ids: Schema.Array(Schema.Int),
});

const reorder = panelRoute({
  method: "POST",
  nav: "venues",
  path: `${VENUES}do/reorder`,
  respond: (panel) =>
    Effect.tryPromise({
      catch: (cause) => new UnreadableFormBody({ cause }),
      try: () => panel.context.request.json(),
    }).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(ReorderBody)),
      Effect.option,
      Effect.flatMap((body) =>
        Option.match(body, {
          onNone: () =>
            Effect.succeed(json({ error: "Invalid space_ids" }, 400)),
          onSome: (order) =>
            reorderSpacesHandler({
              eventSlug: panel.event.slug,
              parentId: order.parent_pk,
              spaceIds: order.space_ids,
            }).pipe(Effect.as(json({ success: true }))),
        })
      )
    ),
});

export const venueRoutes: readonly Route[] = [
  list,
  ...createTop,
  ...createNested,
  ...edit,
  ...copy,
  action("delete", "Space deleted successfully."),
  action("duplicate", "Space duplicated successfully."),
  reorder,
];
