import type { Event, Space, SphereId } from "@zagrajmy/core";
import { EventStore, SpaceId, SpaceStore } from "@zagrajmy/core";
import type { SpaceNode } from "@zagrajmy/core/panel/venues";
import { loadSpaceTree, reparentTargets } from "@zagrajmy/core/panel/venues";
import { Data, Effect, Option } from "effect";

import type {
  SpaceCopyFlags,
  SpaceFormFlags,
  SpaceNodeRow,
  VenuesFlags,
} from "../../../client/panel/venues/flags.js";
import type { Translator } from "../../../ui/i18n.js";

const flatten = (nodes: readonly SpaceNode[]): readonly SpaceNodeRow[] =>
  nodes.flatMap((node) => [
    {
      acceptsChildren: node.acceptsChildren,
      capacity: node.space.capacity,
      id: node.space.id,
      isLeaf: node.isLeaf,
      location: node.space.location,
      name: node.space.name,
      parentId: node.space.parentId,
      trackNames: node.trackNames,
      undeletable: node.undeletable,
    },
    ...flatten(node.children),
  ]);

const otherEvents = Effect.fn("PanelPages.otherEvents")(function* otherEvents(
  event: Event,
  sphereId: SphereId
) {
  const events = yield* (yield* EventStore).listBySphere(sphereId);

  return events.filter((candidate) => candidate.id !== event.id);
});

const spaceInEvent = Effect.fn("PanelPages.spaceInEvent")(
  function* spaceInEvent(event: Event, raw: string) {
    if (!/^\d+$/u.test(raw)) {
      return Option.none();
    }

    return yield* (yield* SpaceStore)
      .readInEvent({ eventId: event.id, id: SpaceId.make(Number(raw)) })
      .pipe(
        Effect.asSome,
        Effect.catchTag("NotFound", () => Effect.succeedNone)
      );
  }
);

export const loadVenues = Effect.fn("PanelPages.loadVenues")(
  function* loadVenues(event: Event, sphereId: SphereId) {
    const { tree } = yield* loadSpaceTree(event.id);
    const others = yield* otherEvents(event, sphereId);

    const flags: VenuesFlags = {
      canCopy: others.length > 0,
      eventSlug: event.slug,
      nodes: flatten(tree),
    };

    return flags;
  }
);

const venuesPath = (event: Event, rest: string) =>
  `/panel/event/${event.slug}/venues/${rest}`;

export const loadSpaceCreate = Effect.fn("PanelPages.loadSpaceCreate")(
  function* loadSpaceCreate(event: Event, parent: Option.Option<string>) {
    const emptyValues = {
      capacity: "",
      description: "",
      location: "",
      name: "",
      parent: "",
    };

    if (Option.isNone(parent)) {
      const flags: SpaceFormFlags = {
        action: venuesPath(event, "create"),
        editing: false,
        parentChoices: [],
        parentName: "",
        values: emptyValues,
      };

      return Option.some(flags);
    }

    const found = yield* spaceInEvent(event, parent.value);

    const toFlags = (space: Space): SpaceFormFlags => ({
      action: venuesPath(event, `${space.id}/create`),
      editing: false,
      parentChoices: [],
      parentName: space.name,
      values: emptyValues,
    });

    return found.pipe(Option.map(toFlags));
  }
);

export const loadSpaceEdit = Effect.fn("PanelPages.loadSpaceEdit")(
  function* loadSpaceEdit(event: Event, raw: string, translator: Translator) {
    const found = yield* spaceInEvent(event, raw);

    if (Option.isNone(found)) {
      return Option.none<SpaceFormFlags>();
    }

    const space = found.value;
    const { tree } = yield* loadSpaceTree(event.id);

    const flags: SpaceFormFlags = {
      action: venuesPath(event, `${space.id}/edit`),
      editing: true,
      parentChoices: [
        { label: translator.t("Top level"), value: "" },
        ...reparentTargets(tree, space.id).map((target) => ({
          label: target.path,
          value: String(target.id),
        })),
      ],
      parentName: "",
      values: {
        capacity: space.capacity === null ? "" : String(space.capacity),
        description: space.description,
        location: space.location,
        name: space.name,
        parent: space.parentId === null ? "" : String(space.parentId),
      },
    };

    return Option.some(flags);
  }
);

export type SpaceCopyPage = Data.TaggedEnum<{
  Missing: { readonly spaceKey: string };
  NoTargets: { readonly spaceName: string };
  Ready: { readonly flags: SpaceCopyFlags };
}>;

export const SpaceCopyPage = Data.taggedEnum<SpaceCopyPage>();

export const loadSpaceCopy = Effect.fn("PanelPages.loadSpaceCopy")(
  function* loadSpaceCopy(event: Event, sphereId: SphereId, raw: string) {
    const found = yield* spaceInEvent(event, raw);

    if (Option.isNone(found)) {
      return SpaceCopyPage.Missing({ spaceKey: raw });
    }

    const others = yield* otherEvents(event, sphereId);

    if (others.length === 0) {
      return SpaceCopyPage.NoTargets({ spaceName: found.value.name });
    }

    return SpaceCopyPage.Ready({
      flags: {
        action: venuesPath(event, `${found.value.id}/do/copy`),
        choices: others.map((other) => ({
          label: other.name,
          value: String(other.id),
        })),
        spaceName: found.value.name,
      },
    });
  }
);
