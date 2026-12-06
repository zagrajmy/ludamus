import {
  AgendaItemStore,
  CurrentSphere,
  EventStore,
  SessionId,
  SessionStore,
} from "@zagrajmy/core";
import { EVENT_TIME_ZONE } from "@zagrajmy/core/availability";
import { currentPanelAccess, grantsWrite } from "@zagrajmy/core/panel/access";
import {
  busyBySpace,
  initialStart,
  placementMinutes,
  resolveEventToggle,
  wallClockOf,
} from "@zagrajmy/core/placement";
import { formatInstant } from "@zagrajmy/i18n";
import { Effect, Option } from "effect";
import type { DateTime } from "effect";

import type { ProposalAcceptFlags } from "../../client/accept/flags.js";
import { durationLabel } from "../../client/panel/proposals/duration.js";
import { EffectUiPage } from "../effect-ui/page.js";
import { renderSafeMarkdown } from "../markdown.js";
import { dayLabel, offeredName, offeredOf } from "../offered-times.js";
import { mediaUrl } from "../request-context.js";
import type { RequestContext } from "../request-context.js";
import { Routed } from "../routed.js";
import { providePanelServices } from "./panel/context.js";

export const ACCEPT_PAGE_PATH =
  /^\/event\/(?<eventSlug>[^/]+)\/session\/(?<sessionId>\d+)\/accept\/$/u;

const LOGIN_URL = "/crowd/login-required/";

const redirectWith = (
  location: string,
  level: "error" | "warning",
  text: string
) => Routed.Redirect({ flashes: [{ level, text }], location, status: 302 });

const loadAccept = Effect.fn("ProposalAccept.load")(function* loadAccept(
  context: RequestContext,
  options: Readonly<{ eventSlug: string; sessionId: number }>
) {
  const { t } = context.translator;
  const { locale } = context.translator;
  const sphere = yield* CurrentSphere;
  const sessions = yield* SessionStore;
  const missing = redirectWith("/", "error", t("Session not found."));

  const session = yield* sessions.read(SessionId.make(options.sessionId)).pipe(
    Effect.map(Option.some),
    Effect.catchTag("NotFound", () => Effect.succeed(Option.none()))
  );

  if (Option.isNone(session)) {
    return missing;
  }

  const event = yield* (yield* EventStore)
    .readInSphere({ id: session.value.eventId, sphereId: sphere.id })
    .pipe(
      Effect.map(Option.some),
      Effect.catchTag("NotFound", () => Effect.succeed(Option.none()))
    );

  if (Option.isNone(event) || event.value.slug !== options.eventSlug) {
    return missing;
  }

  const eventHref = `/event/${event.value.slug}/`;

  if (session.value.status !== "pending") {
    return redirectWith(
      eventHref,
      "warning",
      t("This proposal has already been accepted.")
    );
  }

  const access = yield* currentPanelAccess();

  if (!Option.exists(access, grantsWrite)) {
    return redirectWith(
      eventHref,
      "error",
      t("You don't have permission to accept proposals for this event.")
    );
  }

  const proposal = session.value;
  const spaces = yield* sessions.readSpaceOptions(proposal.id);

  const toggle = yield* (yield* EventStore).readSessionSpaceToggle(
    event.value.id
  );

  const spaceRequired = resolveEventToggle(toggle);

  const offered = offeredOf({
    parts: yield* sessions.readAvailabilityParts(proposal.id),
    slots: yield* sessions.readPreferredTimeSlots(proposal.id),
  });

  const agenda = yield* (yield* AgendaItemStore).listByEvent(event.value.id);
  const fieldValues = yield* sessions.readFieldValues(proposal.id);

  const format = (at: DateTime.Utc, pattern: string) =>
    formatInstant({ at, format: pattern, locale });

  const length = durationLabel(proposal.duration);
  const minutes = placementMinutes(proposal.duration);

  const times = offered.map(
    (entry) =>
      `${dayLabel({ day: entry.day, format: "l, M j", locale })} ${offeredName({ entry, translator: context.translator })}`
  );

  const flags: ProposalAcceptFlags = {
    availability: times,
    blocker: spaceRequired && spaces.length === 0 ? "spaces" : "none",
    busy: busyBySpace({
      items: agenda.filter((item) => item.sessionId !== proposal.id),
      spaceIds: spaces.map((space) => space.id),
      timeZone: EVENT_TIME_ZONE,
    }),
    contactEmail: proposal.contactEmail,
    coverUrl: proposal.coverImage === "" ? "" : mediaUrl(proposal.coverImage),
    descriptionHtml:
      proposal.description === ""
        ? ""
        : renderSafeMarkdown(proposal.description),
    durationMinutes: minutes,
    eventName: event.value.name,
    eventSlug: event.value.slug,
    facilitatorName: proposal.facilitatorName,
    facts: [
      ...(proposal.participantsLimit > 0
        ? [{ label: t("Seats"), value: String(proposal.participantsLimit) }]
        : []),
      ...(length === "" ? [] : [{ label: t("Length"), value: length }]),
      ...(proposal.minAge > 0
        ? [
            {
              label: t("Minimum Age"),
              value: t("%(age)s+ years", { age: proposal.minAge }),
            },
          ]
        : []),
      { label: t("Submitted"), value: format(proposal.creationTime, "M j, Y") },
    ],
    fieldValues: fieldValues.map((answer) => ({
      label: answer.fieldName,
      value: Array.isArray(answer.value)
        ? answer.value.join(", ")
        : String(answer.value),
    })),
    locale,
    offeredHint:
      times.length === 0
        ? ""
        : t("The facilitator offered: %(times)s", { times: times.join(", ") }),
    sessionId: proposal.id,
    spaceRequired,
    spaces: spaces.map((space) => ({
      group: space.group === "" ? t("Ungrouped") : space.group,
      id: space.id,
      label: space.name,
    })),
    startTime: wallClockOf({
      instant: initialStart({
        eventStart: event.value.startTime,
        offered,
        timeZone: EVENT_TIME_ZONE,
      }),
      timeZone: EVENT_TIME_ZONE,
    }),
    title: proposal.title,
  };

  return Routed.Page({
    page: EffectUiPage.ProposalAccept({ flags }),
    status: 200,
  });
});

export const routeProposalAccept = (
  context: RequestContext,
  options: Readonly<{ eventSlug: string; sessionId: number }>
) =>
  Option.isNone(context.viewer)
    ? Effect.succeed(
        Routed.Redirect({
          location: `${LOGIN_URL}?next=${encodeURIComponent(context.url.pathname).replaceAll("%2F", "/")}`,
          status: 302,
        })
      )
    : loadAccept(context, options).pipe(providePanelServices(context));
