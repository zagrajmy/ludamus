import { implement } from "@zagrajmy/capability/implement";
import { Effect } from "effect";

import {
  copySpaceToEventContract,
  createSpaceContract,
  deleteSpaceContract,
  duplicateSpaceContract,
  reorderSpacesContract,
  updateSpaceContract,
} from "../contracts.js";
import { EventId, SpaceId } from "../ids.js";
import { CurrentSphere } from "../ports/current-sphere.js";
import { EventStore } from "../ports/event-store.js";
import { NotFound } from "../ports/not-found.js";
import { SpaceStore } from "../ports/space-store.js";
import { StoreTransaction } from "../ports/transaction.js";
import { SPACE_MAX_DEPTH } from "../space.js";
import type { Space } from "../space.js";
import { uniqueSlug } from "../unique-slug.js";
import { requirePanelEvent } from "./access.js";
import { FormInvalid, formError } from "./schemas.js";
import type {
  FormError,
  SpaceCopy,
  SpaceEditForm,
  SpaceForm,
  SpaceRef,
  SpaceReorder,
} from "./schemas.js";

export const SPACE_NO_CHILDREN_REASON =
  "A space holding a scheduled session cannot contain other spaces.";

export const SPACE_UNDELETABLE_REASON = "Has scheduled sessions";

export const SPACE_DELETE_REFUSED =
  "Cannot delete a space with scheduled sessions.";

const SPACE_TOO_DEEP = "Spaces can be nested at most %(max)d levels deep.";

const TEXT_MAX_LENGTH = 255;

const COPY_SUFFIX = /^(?<base>.+?) \(Copy(?: (?<count>\d+))?\)$/u;

export const copyName = (name: string) => {
  const match = COPY_SUFFIX.exec(name);
  const base = match?.groups?.base;

  if (base === undefined) {
    return `${name} (Copy)`;
  }

  return `${base} (Copy ${String(Number(match?.groups?.count ?? "1") + 1)})`;
};

export interface SpaceNode {
  readonly acceptsChildren: boolean;
  readonly children: readonly SpaceNode[];
  readonly isLeaf: boolean;
  readonly space: Space;
  readonly trackNames: readonly string[];
  readonly undeletable: boolean;
}

const childrenOf = (spaces: readonly Space[], parentId: SpaceId | null) =>
  spaces.filter((space) => space.parentId === parentId);

export const subtreeIds = (
  spaces: readonly Space[],
  id: SpaceId
): readonly SpaceId[] => [
  id,
  ...childrenOf(spaces, id).flatMap((child) => subtreeIds(spaces, child.id)),
];

export const buildSpaceTree = (
  options: Readonly<{
    spaces: readonly Space[];
    trackNames: readonly Readonly<{ name: string; spaceId: SpaceId }>[];
    withSessions: ReadonlySet<SpaceId>;
  }>
): readonly SpaceNode[] => {
  const { spaces, trackNames, withSessions } = options;

  const build = (space: Space): SpaceNode => {
    const children = childrenOf(spaces, space.id).map(build);

    return {
      acceptsChildren: !withSessions.has(space.id),
      children,
      isLeaf: children.length === 0,
      space,
      trackNames: trackNames
        .filter((entry) => entry.spaceId === space.id)
        .map((entry) => entry.name)
        .toSorted(),
      undeletable: subtreeIds(spaces, space.id).some((id) =>
        withSessions.has(id)
      ),
    };
  };

  return childrenOf(spaces, null).map(build);
};

export const reparentTargets = (
  tree: readonly SpaceNode[],
  id: SpaceId
): readonly Readonly<{ id: SpaceId; path: string }>[] => {
  const walk = (
    node: SpaceNode,
    ancestors: readonly SpaceNode[]
  ): readonly Readonly<{ id: SpaceId; path: string }>[] => {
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

const depthOf = (spaces: readonly Space[], id: SpaceId | null): number => {
  const space = spaces.find((candidate) => candidate.id === id);

  return space === undefined ? 0 : 1 + depthOf(spaces, space.parentId);
};

const heightOf = (spaces: readonly Space[], id: SpaceId): number =>
  1 + Math.max(0, ...childrenOf(spaces, id).map((c) => heightOf(spaces, c.id)));

const lengthError = (field: string, value: string) =>
  value.length > TEXT_MAX_LENGTH
    ? [
        formError(
          field,
          "Ensure this value has at most %(limit_value)d characters (it has %(show_value)d).",
          { limit_value: TEXT_MAX_LENGTH, show_value: value.length }
        ),
      ]
    : [];

const capacityOf = (
  raw: string
): readonly [number | null, readonly FormError[]] => {
  const trimmed = raw.trim();

  if (trimmed === "") {
    return [null, []];
  }

  if (!/^[+-]?\d+$/u.test(trimmed)) {
    return [null, [formError("capacity", "Enter a whole number.")]];
  }

  const capacity = Number(trimmed);

  return capacity < 1
    ? [null, [formError("capacity", "Capacity must be at least 1.")]]
    : [capacity, []];
};

const nameErrors = (name: string): readonly FormError[] => {
  if (name === "") {
    return [formError("name", "Space name is required.")];
  }

  return name.length > TEXT_MAX_LENGTH
    ? [formError("name", "Space name is too long (max 255 characters).")]
    : [];
};

const cleanSpaceFields = (
  form: Readonly<{
    capacity: string;
    description: string;
    location: string;
    name: string;
  }>
) => {
  const name = form.name.trim();
  const location = form.location.trim();
  const [capacity, capacityErrors] = capacityOf(form.capacity);

  const errors = [
    ...nameErrors(name),
    ...capacityErrors,
    ...lengthError("location", location),
  ];

  return errors.length > 0
    ? Effect.fail(new FormInvalid({ errors }))
    : Effect.succeed({
        capacity,
        description: form.description.trim(),
        location,
        name,
      });
};

const general = (msgid: string, vars: Record<string, number> = {}) =>
  new FormInvalid({ errors: [formError("", msgid, vars)] });

const spaceSlug = (
  options: Readonly<{
    eventId: EventId;
    excludeId: SpaceId | null;
    name: string;
    parentId: SpaceId | null;
  }>
) =>
  Effect.gen(function* freeSlug() {
    const spaces = yield* SpaceStore;

    return yield* uniqueSlug({
      exists: (slug) => spaces.slugExists({ ...options, slug }),
      fallback: "space",
      title: options.name,
    });
  });

const nextOrder = (spaces: readonly Space[], pick: (space: Space) => number) =>
  Math.max(-1, ...spaces.map(pick)) + 1;

const checkParent = Effect.fn("Venues.checkParent")(function* checkParent(
  options: Readonly<{
    eventId: EventId;
    height: number;
    parentId: SpaceId | null;
    spaces: readonly Space[];
  }>
) {
  const { parentId } = options;

  if (parentId === null) {
    return yield* Effect.void;
  }

  const withSessions = yield* (yield* SpaceStore).idsWithSessions(
    options.eventId
  );

  const tooDeep =
    depthOf(options.spaces, parentId) + options.height > SPACE_MAX_DEPTH;

  const refusals = [
    ...(withSessions.includes(parentId)
      ? [general(SPACE_NO_CHILDREN_REASON)]
      : []),
    ...(tooDeep ? [general(SPACE_TOO_DEEP, { max: SPACE_MAX_DEPTH })] : []),
  ];

  const [refusal] = refusals;

  return yield* refusal === undefined ? Effect.void : Effect.fail(refusal);
});

export const createSpaceHandler = Effect.fn("Panel.createSpace")(
  function* createSpaceHandler(form: SpaceForm) {
    const { event } = yield* requirePanelEvent({
      mode: "write",
      slug: form.eventSlug,
    });

    const store = yield* SpaceStore;
    const transaction = yield* StoreTransaction;

    const parentId =
      form.parentId === null
        ? null
        : (yield* store.readInEvent({
            eventId: event.id,
            id: SpaceId.make(form.parentId),
          })).id;

    const fields = yield* cleanSpaceFields(form);

    return yield* transaction.atomic(
      Effect.gen(function* insertSpace() {
        const spaces = yield* store.listByEvent(event.id);

        yield* checkParent({ eventId: event.id, height: 1, parentId, spaces });

        const slug = yield* spaceSlug({
          eventId: event.id,
          excludeId: null,
          name: fields.name,
          parentId,
        });

        const id = yield* store.insert({
          ...fields,
          eventId: event.id,
          order: nextOrder(childrenOf(spaces, parentId), (s) => s.order),
          parentId,
          programmeOrder: nextOrder(spaces, (s) => s.programmeOrder),
          slug,
        });

        return { id };
      })
    );
  }
);

const parentChoice = (
  raw: string,
  targets: readonly Readonly<{ id: SpaceId; path: string }>[]
) => {
  if (raw.trim() === "") {
    return Effect.succeed(null);
  }

  const target = targets.find((entry) => String(entry.id) === raw.trim());

  return target === undefined
    ? Effect.fail(
        new FormInvalid({
          errors: [
            formError(
              "parent",
              "Select a valid choice. %(value)s is not one of the available choices.",
              { value: raw }
            ),
          ],
        })
      )
    : Effect.succeed(target.id);
};

export const loadSpaceTree = Effect.fn("Venues.loadTree")(function* loadTree(
  eventId: EventId
) {
  const store = yield* SpaceStore;
  const spaces = yield* store.listByEvent(eventId);
  const withSessions = yield* store.idsWithSessions(eventId);
  const trackNames = yield* store.trackNamesByEvent(eventId);

  return {
    spaces,
    tree: buildSpaceTree({
      spaces,
      trackNames,
      withSessions: new Set(withSessions),
    }),
  };
});

export const updateSpaceHandler = Effect.fn("Panel.updateSpace")(
  function* updateSpaceHandler(form: SpaceEditForm) {
    const { event } = yield* requirePanelEvent({
      mode: "write",
      slug: form.eventSlug,
    });

    const store = yield* SpaceStore;
    const transaction = yield* StoreTransaction;

    const node = yield* store.readInEvent({
      eventId: event.id,
      id: SpaceId.make(form.spaceId),
    });

    const fields = yield* cleanSpaceFields(form);

    yield* transaction.atomic(
      Effect.gen(function* writeSpace() {
        const { spaces, tree } = yield* loadSpaceTree(event.id);

        const parentId = yield* parentChoice(
          form.parent,
          reparentTargets(tree, node.id)
        );

        const moved = parentId !== node.parentId;

        if (moved) {
          yield* checkParent({
            eventId: event.id,
            height: heightOf(spaces, node.id),
            parentId,
            spaces,
          });
        }

        const slug =
          moved || fields.name !== node.name
            ? yield* spaceSlug({
                eventId: event.id,
                excludeId: node.id,
                name: fields.name,
                parentId,
              })
            : node.slug;

        const siblings = childrenOf(spaces, parentId).filter(
          (space) => space.id !== node.id
        );

        yield* store.update({
          draft: {
            ...fields,
            eventId: event.id,
            order: moved ? nextOrder(siblings, (s) => s.order) : node.order,
            parentId,
            programmeOrder: node.programmeOrder,
            slug,
          },
          id: node.id,
        });
      })
    );

    return {};
  }
);

export const deleteSpaceHandler = Effect.fn("Panel.deleteSpace")(
  function* deleteSpaceHandler(ref: SpaceRef) {
    const { event } = yield* requirePanelEvent({
      mode: "write",
      slug: ref.eventSlug,
    });

    const store = yield* SpaceStore;
    const transaction = yield* StoreTransaction;

    yield* transaction.atomic(
      Effect.gen(function* removeSubtree() {
        const node = yield* store.readInEvent({
          eventId: event.id,
          id: SpaceId.make(ref.spaceId),
        });

        const spaces = yield* store.listByEvent(event.id);
        const withSessions = yield* store.idsWithSessions(event.id);
        const doomed = subtreeIds(spaces, node.id);

        if (doomed.some((id) => withSessions.includes(id))) {
          return yield* general(SPACE_DELETE_REFUSED);
        }

        return yield* store.deleteMany(doomed);
      })
    );

    return {};
  }
);

const cloneSubtree = (
  options: Readonly<{
    eventId: EventId;
    name: string;
    parentId: SpaceId | null;
    source: Space;
    spaces: readonly Space[];
  }>
): Effect.Effect<
  SpaceId,
  Effect.Error<ReturnType<typeof spaceSlug>>,
  SpaceStore
> =>
  Effect.gen(function* clone() {
    const store = yield* SpaceStore;
    const { eventId, name, parentId, source, spaces } = options;
    const existing = yield* store.listByEvent(eventId);

    const slug = yield* spaceSlug({
      eventId,
      excludeId: null,
      name,
      parentId,
    });

    const id = yield* store.insert({
      capacity: source.capacity,
      description: source.description,
      eventId,
      location: source.location,
      name,
      order: source.order,
      parentId,
      programmeOrder: nextOrder(existing, (s) => s.programmeOrder),
      slug,
    });

    yield* Effect.forEach(
      childrenOf(spaces, source.id),
      (child) =>
        cloneSubtree({
          eventId,
          name: child.name,
          parentId: id,
          source: child,
          spaces,
        }),
      { discard: true }
    );

    return id;
  });

export const duplicateSpaceHandler = Effect.fn("Panel.duplicateSpace")(
  function* duplicateSpaceHandler(ref: SpaceRef) {
    const { event } = yield* requirePanelEvent({
      mode: "write",
      slug: ref.eventSlug,
    });

    const store = yield* SpaceStore;
    const transaction = yield* StoreTransaction;

    return yield* transaction.atomic(
      Effect.gen(function* duplicate() {
        const source = yield* store.readInEvent({
          eventId: event.id,
          id: SpaceId.make(ref.spaceId),
        });

        const spaces = yield* store.listByEvent(event.id);

        const id = yield* cloneSubtree({
          eventId: event.id,
          name: copyName(source.name),
          parentId: source.parentId,
          source,
          spaces,
        });

        return { id };
      })
    );
  }
);

export const copySpaceToEventHandler = Effect.fn("Panel.copySpaceToEvent")(
  function* copySpaceToEventHandler(copy: SpaceCopy) {
    const { event } = yield* requirePanelEvent({
      mode: "write",
      slug: copy.eventSlug,
    });

    const sphere = yield* CurrentSphere;
    const store = yield* SpaceStore;
    const transaction = yield* StoreTransaction;

    const target = yield* (yield* EventStore).readInSphere({
      id: EventId.make(copy.targetEventId),
      sphereId: sphere.id,
    });

    if (target.id === event.id) {
      return yield* new NotFound({
        entity: "Event",
        key: String(copy.targetEventId),
      });
    }

    return yield* transaction.atomic(
      Effect.gen(function* copyAcross() {
        const source = yield* store.readInEvent({
          eventId: event.id,
          id: SpaceId.make(copy.spaceId),
        });

        const spaces = yield* store.listByEvent(event.id);

        yield* cloneSubtree({
          eventId: target.id,
          name: source.name,
          parentId: null,
          source,
          spaces,
        });

        return { eventName: target.name };
      })
    );
  }
);

export const reorderSpacesHandler = Effect.fn("Panel.reorderSpaces")(
  function* reorderSpacesHandler(order: SpaceReorder) {
    const { event } = yield* requirePanelEvent({
      mode: "write",
      slug: order.eventSlug,
    });

    yield* (yield* SpaceStore).reorder({
      eventId: event.id,
      ids: order.spaceIds.map((id) => SpaceId.make(id)),
      parentId: order.parentId === null ? null : SpaceId.make(order.parentId),
    });

    return {};
  }
);

export const createSpace = implement(createSpaceContract, createSpaceHandler);

export const updateSpace = implement(updateSpaceContract, updateSpaceHandler);

export const deleteSpace = implement(deleteSpaceContract, deleteSpaceHandler);

export const duplicateSpace = implement(
  duplicateSpaceContract,
  duplicateSpaceHandler
);

export const copySpaceToEvent = implement(
  copySpaceToEventContract,
  copySpaceToEventHandler
);

export const reorderSpaces = implement(
  reorderSpacesContract,
  reorderSpacesHandler
);
