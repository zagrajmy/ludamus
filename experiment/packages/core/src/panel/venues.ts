import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import type { Event } from "../event.js";
import { EventId } from "../ids.js";
import {
  columns,
  decoded,
  done,
  inEvent,
  invalid,
  INVALID_CHOICE,
  notFound,
  operation,
  refused,
  sqlNow,
} from "../op.js";
import { SPACE_MAX_DEPTH } from "../space.js";
import { uniqueSlug } from "../unique-slug.js";

const SpaceRow = Schema.Struct({
  capacity: Schema.NullOr(Schema.Int),
  description: Schema.String,
  id: Schema.Int,
  location: Schema.String,
  name: Schema.String,
  order: Schema.Int,
  parentId: Schema.NullOr(Schema.Int),
  programmeOrder: Schema.Int,
  slug: Schema.String,
});

export type SpaceRow = typeof SpaceRow.Type;

export interface SpaceNode {
  readonly acceptsChildren: boolean;
  readonly children: readonly SpaceNode[];
  readonly isLeaf: boolean;
  readonly space: SpaceRow;
  readonly trackNames: readonly string[];
  readonly undeletable: boolean;
}

const COPY_SUFFIX = /^(?<base>.+?) \(Copy(?: (?<count>\d+))?\)$/u;

export const copyName = (name: string) => {
  const match = COPY_SUFFIX.exec(name);
  const base = match?.groups?.base;

  return base === undefined
    ? `${name} (Copy)`
    : `${base} (Copy ${String(Number(match?.groups?.count ?? "1") + 1)})`;
};

const childrenOf = (spaces: readonly SpaceRow[], parentId: number | null) =>
  spaces.filter((space) => space.parentId === parentId);

const subtreeIds = (spaces: readonly SpaceRow[], id: number): number[] => [
  id,
  ...childrenOf(spaces, id).flatMap((child) => subtreeIds(spaces, child.id)),
];

const depthOf = (spaces: readonly SpaceRow[], id: number | null): number => {
  const space = spaces.find((candidate) => candidate.id === id);

  return space === undefined ? 0 : 1 + depthOf(spaces, space.parentId);
};

const heightOf = (spaces: readonly SpaceRow[], id: number): number =>
  1 + Math.max(0, ...childrenOf(spaces, id).map((c) => heightOf(spaces, c.id)));

const nextOrder = (values: readonly number[]) => Math.max(-1, ...values) + 1;

export const reparentTargets = (tree: readonly SpaceNode[], id: number) => {
  const walk = (
    node: SpaceNode,
    ancestors: readonly SpaceNode[]
  ): readonly Readonly<{ id: number; path: string }>[] => {
    const lineage = [...ancestors, node];
    const skip = lineage.some((step) => step.space.id === id);
    const path = lineage.map((step) => step.space.name).join(" > ");

    return [
      ...(!skip && node.acceptsChildren ? [{ id: node.space.id, path }] : []),
      ...node.children.flatMap((child) => walk(child, lineage)),
    ];
  };

  return tree.flatMap((root) => walk(root, []));
};

const IdRow = Schema.Struct({ id: Schema.Int });

const TrackName = Schema.Struct({ name: Schema.String, spaceId: Schema.Int });

export const loadSpaceTree = (event: Event) =>
  Effect.gen(function* loadSpaceTreeSteps() {
    const sql = yield* SqlClient;

    const spaces = yield* sql`SELECT ${columns(sql, SpaceRow)} FROM space
      WHERE event_id = ${event.id} ORDER BY "order", name, id LIMIT 2000`.pipe(
      decoded(SpaceRow)
    );

    const busy =
      yield* sql`SELECT DISTINCT ai.space_id AS id FROM agenda_item ai
      JOIN space sp ON sp.id = ai.space_id WHERE sp.event_id = ${event.id}`.pipe(
        decoded(IdRow)
      );

    const tracks = yield* sql`SELECT ts.space_id AS spaceId, t.name AS name
      FROM track_spaces ts JOIN track t ON t.id = ts.track_id
      WHERE t.event_id = ${event.id} ORDER BY t.name`.pipe(decoded(TrackName));

    const withSessions = new Set(busy.map((row) => row.id));

    const build = (space: SpaceRow): SpaceNode => {
      const children = childrenOf(spaces, space.id).map(build);

      return {
        acceptsChildren: !withSessions.has(space.id),
        children,
        isLeaf: children.length === 0,
        space,
        trackNames: tracks.flatMap((track) =>
          track.spaceId === space.id ? [track.name] : []
        ),
        undeletable: subtreeIds(spaces, space.id).some((id) =>
          withSessions.has(id)
        ),
      };
    };

    return { spaces, tree: childrenOf(spaces, null).map(build), withSessions };
  });

const listOf = (event: Event) => `/panel/event/${event.slug}/venues/`;

export const findSpace = (event: Event, id: number) =>
  inEvent(SpaceRow, "space", event, { id });

const freeSlug = (
  event: Event,
  options: Readonly<{ except: number; name: string; parentId: number | null }>
) =>
  SqlClient.pipe(
    Effect.flatMap((sql) =>
      uniqueSlug({
        exists: (slug) =>
          sql`SELECT id FROM space WHERE event_id = ${event.id} AND slug = ${slug}
          AND parent_id IS ${options.parentId} AND id != ${options.except}`.pipe(
            decoded(IdRow),
            Effect.map((rows) => rows.length > 0)
          ),
        fallback: "space",
        title: options.name,
      })
    )
  );

const insertSpace = (
  event: Event,
  space: Omit<SpaceRow, "id" | "programmeOrder" | "slug">
) =>
  Effect.gen(function* insertSpaceSteps() {
    const sql = yield* SqlClient;
    const now = yield* sqlNow;
    const slug = yield* freeSlug(event, { ...space, except: 0 });

    const [{ programmeOrder }] = yield* sql`SELECT
      COALESCE(MAX(programme_order) + 1, 0) AS programmeOrder FROM space
      WHERE event_id = ${event.id}`.pipe(
      Effect.flatMap(
        Schema.decodeUnknownEffect(
          Schema.Tuple([Schema.Struct({ programmeOrder: Schema.Int })])
        )
      )
    );

    const [row] = yield* sql`INSERT INTO space ${sql.insert({
      capacity: space.capacity,
      creation_time: now,
      description: space.description,
      event_id: event.id,
      location: space.location,
      modification_time: now,
      name: space.name,
      order: space.order,
      parent_id: space.parentId,
      programme_order: programmeOrder,
      slug,
    })} RETURNING id`.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.Tuple([IdRow])))
    );

    return row.id;
  });

const cloneTree = (
  options: Readonly<{
    event: Event;
    name: string;
    parentId: number | null;
    source: SpaceRow;
    spaces: readonly SpaceRow[];
  }>
): Effect.Effect<void, Readonly<{ _tag: string }>, SqlClient> =>
  Effect.gen(function* cloneSubtree() {
    const id = yield* insertSpace(options.event, {
      ...options.source,
      name: options.name,
      parentId: options.parentId,
    });

    yield* Effect.forEach(
      childrenOf(options.spaces, options.source.id),
      (child) =>
        cloneTree({
          ...options,
          name: child.name,
          parentId: id,
          source: child,
        }),
      { discard: true }
    );
  });

const placementRefusal = (
  options: Readonly<{
    height: number;
    parentId: number | null;
    spaces: readonly SpaceRow[];
    withSessions: ReadonlySet<number>;
  }>
) => {
  const { parentId } = options;

  if (parentId === null) {
    return Option.none<ReturnType<typeof refused>>();
  }

  if (options.withSessions.has(parentId)) {
    return Option.some(
      refused(
        "A space holding a scheduled session cannot contain other spaces."
      )
    );
  }

  return depthOf(options.spaces, parentId) + options.height > SPACE_MAX_DEPTH
    ? Option.some(
        refused("Spaces can be nested at most %(max)d levels deep.", {
          max: SPACE_MAX_DEPTH,
        })
      )
    : Option.none();
};

const spaceFields = {
  capacity: {
    help: "Set the number of seats for a room that holds sessions, at any level. Leave empty for a space that only groups other spaces.",
    kind: "integer",
    label: "Capacity",
    min: 1,
    tooSmall: "Capacity must be at least 1.",
  },
  description: { kind: "textarea", label: "Description", rows: 3 },
  location: {
    help: "Building address, room number, floor — structural details.",
    kind: "text",
    label: "Location",
    max: 255,
  },
  name: {
    kind: "text",
    label: "Name",
    max: 255,
    required: "Space name is required.",
    tooLong: "Space name is too long (max 255 characters).",
  },
} as const;

export const createSpace = operation({
  description:
    "Add a space to a managed event's venue tree, at the top level or inside parentId; capacity is a whole number of seats or empty for a space that only groups others",
  fields: { ...spaceFields, parentId: { kind: "optionalId" } },
  name: "createSpace",
  run: (input, { event }) =>
    Effect.gen(function* createSpaceSteps() {
      if (
        input.parentId !== null &&
        Option.isNone(yield* findSpace(event, input.parentId))
      ) {
        return yield* notFound("Space not found.");
      }

      const { spaces, withSessions } = yield* loadSpaceTree(event);

      const refusal = placementRefusal({
        height: 1,
        parentId: input.parentId,
        spaces,
        withSessions,
      });

      if (Option.isSome(refusal)) {
        return yield* refusal.value;
      }

      yield* insertSpace(event, {
        ...input,
        order: nextOrder(
          childrenOf(spaces, input.parentId).map((space) => space.order)
        ),
      });

      return yield* done(listOf(event), "Space created successfully.");
    }),
});

export const updateSpace = operation({
  annotations: { idempotent: true },
  description:
    "Edit a space of a managed event; parent is the id of its new parent, or empty for the top level",
  fields: {
    ...spaceFields,
    parent: {
      help: "Move this space elsewhere, or choose Top level to flatten it.",
      kind: "select",
      label: "Parent",
    },
    spaceId: { kind: "choice" },
  },
  name: "updateSpace",
  run: (input, { event }) =>
    Effect.gen(function* updateSpaceSteps() {
      const found = yield* findSpace(event, input.spaceId);

      if (Option.isNone(found)) {
        return yield* notFound("Space not found.");
      }

      const node = found.value;
      const { spaces, tree, withSessions } = yield* loadSpaceTree(event);

      const target = reparentTargets(tree, node.id).find(
        (candidate) => String(candidate.id) === input.parent
      );

      if (input.parent !== "" && target === undefined) {
        return yield* invalid("parent", INVALID_CHOICE, {
          value: input.parent,
        });
      }

      const parentId = target?.id ?? null;
      const moved = parentId !== node.parentId;

      const refusal = moved
        ? placementRefusal({
            height: heightOf(spaces, node.id),
            parentId,
            spaces,
            withSessions,
          })
        : Option.none();

      if (Option.isSome(refusal)) {
        return yield* refusal.value;
      }

      const sql = yield* SqlClient;

      const slug =
        moved || input.name !== node.name
          ? yield* freeSlug(event, { ...input, except: node.id, parentId })
          : node.slug;

      const order = moved
        ? nextOrder(
            childrenOf(spaces, parentId).flatMap((space) =>
              space.id === node.id ? [] : [space.order]
            )
          )
        : node.order;

      yield* sql`UPDATE space SET ${sql.update({
        capacity: input.capacity,
        description: input.description,
        location: input.location,
        modification_time: yield* sqlNow,
        name: input.name,
        order,
        parent_id: parentId,
        slug,
      })} WHERE id = ${node.id} AND event_id = ${event.id}`;

      return yield* done(listOf(event), "Space updated successfully.");
    }),
});

export const deleteSpace = operation({
  annotations: { destructive: true },
  description:
    "Delete a space of a managed event and everything inside it; refused while any of them holds a scheduled session",
  fields: { spaceId: { kind: "choice" } },
  name: "deleteSpace",
  run: ({ spaceId }, { event }) =>
    Effect.gen(function* deleteSpaceSteps() {
      if (Option.isNone(yield* findSpace(event, spaceId))) {
        return yield* notFound("Space not found.");
      }

      const { spaces, withSessions } = yield* loadSpaceTree(event);
      const doomed = subtreeIds(spaces, spaceId);

      if (doomed.some((id) => withSessions.has(id))) {
        return yield* refused("Cannot delete a space with scheduled sessions.");
      }

      const sql = yield* SqlClient;

      yield* sql`DELETE FROM track_spaces WHERE ${sql.in("space_id", doomed)}`;
      yield* sql`DELETE FROM event_map_spaces WHERE ${sql.in("space_id", doomed)}`;
      yield* sql`UPDATE schedule_change_log SET old_space_id = NULL WHERE ${sql.in("old_space_id", doomed)}`;
      yield* sql`UPDATE schedule_change_log SET new_space_id = NULL WHERE ${sql.in("new_space_id", doomed)}`;
      yield* sql`DELETE FROM space WHERE ${sql.in("id", doomed)}`;

      return yield* done(listOf(event), "Space deleted successfully.");
    }),
});

export const duplicateSpace = operation({
  description:
    "Copy a space and everything inside it next to itself, named with a (Copy) suffix",
  fields: { spaceId: { kind: "choice" } },
  name: "duplicateSpace",
  run: ({ spaceId }, { event }) =>
    Effect.gen(function* duplicateSpaceSteps() {
      const source = yield* findSpace(event, spaceId);

      if (Option.isNone(source)) {
        return yield* notFound("Space not found.");
      }

      const { spaces } = yield* loadSpaceTree(event);

      yield* cloneTree({
        event,
        name: copyName(source.value.name),
        parentId: source.value.parentId,
        source: source.value,
        spaces,
      });

      return yield* done(listOf(event), "Space duplicated successfully.");
    }),
});

const OtherEvent = Schema.Struct({
  id: EventId,
  name: Schema.String,
  slug: Schema.String,
});

export const otherEvents = (event: Event) =>
  SqlClient.pipe(
    Effect.flatMap((sql) =>
      sql`SELECT id, name, slug FROM event WHERE sphere_id = ${event.sphereId}
        AND id != ${event.id} ORDER BY start_time, id LIMIT 500`.pipe(
        decoded(OtherEvent)
      )
    )
  );

export const copySpaceToEvent = operation({
  description:
    "Copy a space and everything inside it into another event of the same sphere, as a top-level space there",
  fields: {
    spaceId: { kind: "choice" },
    targetEventId: { kind: "choice", label: "Target Event" },
  },
  name: "copySpaceToEvent",
  run: ({ spaceId, targetEventId }, { event }) =>
    Effect.gen(function* copySpaceToEventSteps() {
      const target = (yield* otherEvents(event)).find(
        (other) => other.id === targetEventId
      );

      if (target === undefined) {
        return yield* invalid("targetEventId", INVALID_CHOICE, {
          value: targetEventId,
        });
      }

      const source = yield* findSpace(event, spaceId);

      if (Option.isNone(source)) {
        return yield* notFound("Space not found.");
      }

      const { spaces } = yield* loadSpaceTree(event);

      yield* cloneTree({
        event: { ...event, id: target.id },
        name: source.value.name,
        parentId: null,
        source: source.value,
        spaces,
      });

      return yield* done(
        listOf(event),
        "Space copied to %(event)s successfully.",
        { event: target.name }
      );
    }),
});

export const reorderSpaces = operation({
  annotations: { idempotent: true },
  description:
    "Set the order of the spaces directly inside parentId (or at the top level when it is null) of a managed event; ids outside that list are left alone",
  fields: {
    parentId: { kind: "optionalId" },
    spaceIds: { kind: "checkboxes" },
  },
  name: "reorderSpaces",
  run: ({ parentId, spaceIds }, { event }) =>
    Effect.gen(function* reorderSpacesSteps() {
      const sql = yield* SqlClient;
      const now = yield* sqlNow;

      yield* Effect.forEach(
        spaceIds,
        (id, order) => sql`UPDATE space SET "order" = ${order},
          modification_time = ${now} WHERE id = ${id} AND event_id = ${event.id}
          AND parent_id IS ${parentId} AND "order" != ${order}`,
        { discard: true }
      );

      return yield* done(listOf(event), "Space order saved.");
    }),
});
