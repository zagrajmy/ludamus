import type { Event, Space, SphereId } from "@zagrajmy/core";
import { EventStore, SpaceId, SpaceStore } from "@zagrajmy/core";
import type { FormError } from "@zagrajmy/core/contracts";
import type { SpaceNode } from "@zagrajmy/core/panel/venues";
import { loadSpaceTree, reparentTargets } from "@zagrajmy/core/panel/venues";
import { Context, Data, Effect, Option } from "effect";

import type {
  SpaceCopyFlags,
  SpaceFormFlags,
  SpaceFormValues,
  SpaceNodeRow,
  VenuesFlags,
} from "../../../client/panel/venues/flags.js";
import type { Translator } from "../../../ui/i18n.js";
import { CsrfToken } from "./context.js";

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
      csrfToken: yield* CsrfToken,
      eventSlug: event.slug,
      nodes: flatten(tree),
    };

    return flags;
  }
);

export type PostedSpaceForm = Readonly<{
  errors: readonly FormError[];
  target: string;
  values: Partial<SpaceFormValues>;
}>;

export const PostedSpaceForm = Context.Reference<
  Option.Option<PostedSpaceForm>
>("@zagrajmy/web/PostedSpaceForm", { defaultValue: () => Option.none() });

const withPosted = Effect.fn("PanelPages.withPosted")(function* withPosted(
  raw: Omit<SpaceFormFlags, "csrfToken">
) {
  const posted = yield* PostedSpaceForm;
  const flags: SpaceFormFlags = { ...raw, csrfToken: yield* CsrfToken };

  return Option.match(posted, {
    onNone: () => flags,
    onSome: ({ errors, values }): SpaceFormFlags => ({
      ...flags,
      errors,
      values: { ...flags.values, ...values },
    }),
  });
});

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
      return Option.some(
        yield* withPosted({
          action: venuesPath(event, "create"),
          editing: false,
          errors: [],
          parentChoices: [],
          parentName: "",
          values: emptyValues,
        })
      );
    }

    const found = yield* spaceInEvent(event, parent.value);

    const toFlags = (space: Space): Omit<SpaceFormFlags, "csrfToken"> => ({
      action: venuesPath(event, `${space.id}/create`),
      editing: false,
      errors: [],
      parentChoices: [],
      parentName: space.name,
      values: emptyValues,
    });

    return Option.isNone(found)
      ? Option.none<SpaceFormFlags>()
      : Option.some(yield* withPosted(toFlags(found.value)));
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

    const flags: Omit<SpaceFormFlags, "csrfToken"> = {
      action: venuesPath(event, `${space.id}/edit`),
      editing: true,
      errors: [],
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

    return Option.some(yield* withPosted(flags));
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

    const posted = yield* PostedSpaceForm;

    return SpaceCopyPage.Ready({
      flags: {
        action: venuesPath(event, `${found.value.id}/do/copy`),
        choices: others.map((other) => ({
          label: other.name,
          value: String(other.id),
        })),
        csrfToken: yield* CsrfToken,
        errors: Option.match(posted, {
          onNone: () => [],
          onSome: ({ errors }) => errors,
        }),
        spaceName: found.value.name,
        target: Option.match(posted, {
          onNone: () => "",
          onSome: ({ target }) => target,
        }),
      },
    });
  }
);
