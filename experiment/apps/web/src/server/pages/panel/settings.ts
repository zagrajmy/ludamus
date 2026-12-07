import type { Event } from "@zagrajmy/core";
import { EventStore } from "@zagrajmy/core";
import { EVENT_TIME_ZONE } from "@zagrajmy/core/availability";
import {
  choiceOf,
  loadEventSettingsDefaults,
  publicationChoiceOf,
} from "@zagrajmy/core/panel/event-settings";
import { loadSphereSettings } from "@zagrajmy/core/panel/sphere-settings";
import { wallClockOf } from "@zagrajmy/core/placement";
import { DateTime, Effect, Option } from "effect";

import type {
  EventSettingsFlags,
  ProposalSettingsFlags,
  SphereSettingsFlags,
} from "../../../client/panel/settings/flags.js";
import { mediaUrl } from "../../request-context.js";

const wall = (instant: DateTime.Utc) =>
  wallClockOf({ instant, timeZone: EVENT_TIME_ZONE });

const stored = (path: string, name: string) =>
  Option.liftPredicate(
    {
      name: name === "" ? (path.split("/").pop() ?? path) : name,
      url: mediaUrl(path),
    },
    () => path !== ""
  );

export const loadEventSettings = Effect.fn("PanelPages.loadEventSettings")(
  function* loadEventSettings(event: Event) {
    const defaults = yield* loadEventSettingsDefaults(event);
    const now = yield* DateTime.now;

    const flags: EventSettingsFlags = {
      cover: stored(event.coverImage, event.coverImageOriginalName),
      eventSlug: event.slug,
      logo: stored(event.logo, event.logoOriginalName),
      sphereDefaults: {
        allowFacilitatorSessionEdit: defaults.sphereAllowFacilitatorSessionEdit,
        parleyEventsEnabled: defaults.sphereParleyEventsEnabled,
        requireSessionSpace: defaults.sphereRequireSessionSpace,
      },
      values: {
        address: event.address,
        allowFacilitatorSessionEdit: choiceOf(
          event.allowFacilitatorSessionEdit
        ),
        autoConfirmSessions: event.autoConfirmSessions,
        description: event.description,
        endTime: wall(event.endTime),
        name: event.name,
        parleyEnabled: choiceOf(defaults.eventParleyEnabled),
        publication: publicationChoiceOf(event, now),
        publicationTime:
          event.publicationTime === null ? "" : wall(event.publicationTime),
        requireSessionSpace: choiceOf(defaults.eventRequireSessionSpace),
        slug: event.slug,
        startTime: wall(event.startTime),
        useParticipantsLabel: event.useParticipantsLabel,
        useSessionCoverPlaceholders: event.useSessionCoverPlaceholders,
      },
    };

    return flags;
  }
);

export const loadProposalSettings = Effect.fn(
  "PanelPages.loadProposalSettings"
)(function* loadProposalSettings(event: Event) {
  const settings = yield* (yield* EventStore).readProposalSettings(event.id);

  const flags: ProposalSettingsFlags = {
    eventSlug: event.slug,
    values: {
      allowAnonymousProposals: settings.allowAnonymousProposals,
      description: settings.description,
      proposalEndTime:
        event.proposalEndTime === null ? "" : wall(event.proposalEndTime),
      proposalStartTime:
        event.proposalStartTime === null ? "" : wall(event.proposalStartTime),
    },
  };

  return flags;
});

export const loadSphereSettingsPage = Effect.fn(
  "PanelPages.loadSphereSettings"
)(function* loadSphereSettingsPage() {
  const settings = yield* loadSphereSettings();

  const flags: SphereSettingsFlags = {
    logo: stored(settings.logo, settings.logoOriginalName),
    name: settings.name,
    values: {
      allowFacilitatorSessionEdit: settings.allowFacilitatorSessionEdit,
      encountersPolicy: settings.encountersPolicy,
      eventCoverButtonsAtBottom: settings.eventCoverButtonsAtBottom,
      parleyEnabled: settings.parleyEnabled,
      parleyEventsEnabled: settings.parleyEventsEnabled,
      parleyOrganizersEnabled: settings.parleyOrganizersEnabled,
      requireSessionSpace: settings.requireSessionSpace,
    },
  };

  return flags;
});
