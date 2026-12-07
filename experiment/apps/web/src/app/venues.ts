import { valuesOf } from "@zagrajmy/core/op";
import {
  copySpaceToEvent,
  createSpace,
  deleteSpace,
  duplicateSpace,
  loadSpaceTree,
  otherEvents,
  reorderSpaces,
  reparentTargets,
  findSpace,
  updateSpace,
} from "@zagrajmy/core/panel/venues";
import type { SpaceNode, SpaceRow as Space } from "@zagrajmy/core/panel/venues";
import { Effect, Option, Schema } from "effect";
import type { View } from "effect/ui";

import { LinkButton } from "../client/effect-ui/kit/button.js";
import { Icon } from "../client/effect-ui/kit/icon.js";
import {
  EmptyCard,
  InfoPopover,
  PillList,
} from "../client/effect-ui/kit/panel.js";
import { TabShell } from "../client/effect-ui/kit/tabs.js";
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
import { actionRoute, formRoutes, loaded } from "./form.js";
import type { Loaded } from "./form.js";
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
      const { tree } = yield* loadSpaceTree(panel.event);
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

const missing = (panel: PanelContext) =>
  redirect(listOf(panel), [
    { level: "error", text: panel.context.translator.t("Space not found.") },
  ]);

const withSpace = <E, R>(
  panel: PanelContext,
  raw: string,
  then: (space: Space) => Effect.Effect<Loaded | Reply, E, R>
) =>
  /^\d+$/u.test(raw)
    ? Effect.flatMap(findSpace(panel.event, Number(raw)), (found) =>
        Option.match(found, {
          onNone: () => Effect.succeed(missing(panel)),
          onSome: then,
        })
      )
    : Effect.succeed<Loaded | Reply>(missing(panel));

const SHOW = ["name", "capacity", "location", "description"] as const;

const create = {
  cancel: listOf,
  nav: "venues",
  op: createSpace,
  show: SHOW,
  submit: "Create space",
  title: "New space",
} as const;

const spaceKey = ({ space }: Readonly<{ space: string }>) => ({
  spaceId: space,
});

export const venueRoutes: readonly Route[] = [
  list,
  ...formRoutes({ ...create, path: `${VENUES}create/` }),
  ...formRoutes({
    ...create,
    keys: ({ space }) => ({ parentId: space }),
    load: (panel, { space }) =>
      withSpace(panel, space, (parent) =>
        Effect.succeed(
          loaded({
            subtitle: `${panel.event.name} · ${named(panel.context.translator, "inside %(name)s", parent.name)}`,
          })
        )
      ),
    path: `${VENUES}:space/create/`,
  }),
  ...formRoutes({
    cancel: listOf,
    keys: spaceKey,
    load: (panel, { space }) =>
      withSpace(panel, space, (found) =>
        Effect.map(loadSpaceTree(panel.event), ({ tree }) =>
          loaded({
            choices: {
              parent: [
                { label: panel.context.translator.t("Top level"), value: "" },
                ...reparentTargets(tree, found.id).map((target) => ({
                  label: target.path,
                  value: String(target.id),
                })),
              ],
            },
            initial: valuesOf({ ...found, parent: found.parentId ?? "" }),
          })
        )
      ),
    nav: "venues",
    op: updateSpace,
    path: `${VENUES}:space/edit/`,
    show: [...SHOW, "parent"],
    submit: "Save",
    title: "Edit space",
  }),
  ...formRoutes({
    cancel: listOf,
    keys: spaceKey,
    load: (panel, { space }) =>
      withSpace(panel, space, (found) =>
        Effect.map(otherEvents(panel.event), (others) =>
          others.length === 0
            ? redirect(listOf(panel), [
                {
                  level: "warning",
                  text: panel.context.translator.t(
                    "No other events available to copy to."
                  ),
                },
              ])
            : loaded({
                choices: {
                  targetEventId: others.map((other) => ({
                    label: other.name,
                    value: String(other.id),
                  })),
                },
                subtitle: `${panel.event.name} · ${found.name}`,
              })
        )
      ),
    nav: "venues",
    op: copySpaceToEvent,
    path: `${VENUES}:space/do/copy`,
    show: ["targetEventId"],
    submit: "Copy",
    title: "Copy space",
  }),
  actionRoute({
    back: listOf,
    keys: spaceKey,
    nav: "venues",
    op: deleteSpace,
    path: `${VENUES}:space/delete/`,
  }),
  actionRoute({
    back: listOf,
    keys: spaceKey,
    nav: "venues",
    op: duplicateSpace,
    path: `${VENUES}:space/duplicate/`,
  }),
  panelRoute({
    method: "POST",
    nav: "venues",
    path: `${VENUES}do/reorder`,
    respond: (panel) =>
      Effect.tryPromise({
        catch: (cause) => new UnreadableFormBody({ cause }),
        try: () => panel.context.request.json(),
      }).pipe(
        Effect.flatMap(
          Schema.decodeUnknownEffect(
            Schema.Struct({
              parent_pk: Schema.NullOr(Schema.Int),
              space_ids: Schema.Array(Schema.Int),
            })
          )
        ),
        Effect.option,
        Effect.flatMap((body) =>
          Option.match(body, {
            onNone: () =>
              Effect.succeed(json({ error: "Invalid space_ids" }, 400)),
            onSome: (order) =>
              reorderSpaces
                .execute(
                  panel.event.slug,
                  valuesOf({
                    parentId: order.parent_pk,
                    spaceIds: order.space_ids,
                  })
                )
                .pipe(Effect.as(json({ success: true }))),
          })
        )
      ),
  }),
];
