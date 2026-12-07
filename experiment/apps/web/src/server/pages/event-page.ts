import {
  BookmarkStore,
  CurrentSphere,
  EnrollmentConfigStore,
  ParticipationStore,
  SessionStore,
  SphereId,
  UserDirectory,
  UserId,
  publicDisplayName,
  readEventPage,
  readEventSessionPage,
} from "@zagrajmy/core";
import type {
  EnrollmentConfig,
  EventPage,
  SessionCard,
  SessionField,
} from "@zagrajmy/core/contracts";
import {
  accessSeats,
  canEnrollNow,
  viewerAccess,
} from "@zagrajmy/core/enrollment/windows";
import { formatDuration } from "@zagrajmy/core/proposal/durations";
import type { Locale } from "@zagrajmy/i18n";
import { formatDate, formatInstant, shortDate } from "@zagrajmy/i18n";
import { DateTime, Effect, Option, Predicate, Schema } from "effect";

import type {
  Availability,
  EventPageFlags,
  FieldPill,
  IconGlyph,
  RoomGrid,
  SessionView,
  StatusPill,
} from "../../client/event-page/flags.js";
import type { Translator } from "../../ui/i18n.js";
import type { IconData } from "../../ui/icon.js";
import * as icons from "../../ui/icons.js";
import { markdownSummary, renderSafeMarkdown } from "../markdown.js";
import { dayLabel, offeredName, offeredOf } from "../offered-times.js";
import { mediaUrl, placeholderCoverUrl } from "../request-context.js";
import type { RequestContext } from "../request-context.js";
import { buildCardDays, buildLedger, buildRoomGrid } from "./event-schedule.js";
import type { Booked } from "./event-schedule.js";

const MAX_VISIBLE_PILLS = 4;

const SCARCE_THRESHOLD = 0.2;

const ROSTER_PREVIEW = 4;

const NO_ROOMS: RoomGrid = { columns: [], days: [], rows: [] };

const iconIndex: Readonly<Record<string, IconData>> = icons;

const camel = (name: string) =>
  name.replaceAll(/-(?<letter>[a-z0-9])/gu, (_match, letter: string) =>
    letter.toUpperCase()
  );

const iconNamed = (name: string): Option.Option<IconGlyph> =>
  name === ""
    ? Option.none()
    : Option.fromNullishOr(iconIndex[`${camel(name)}Mini`]);

const millis = (instant: DateTime.Utc) => DateTime.toEpochMillis(instant);

const format = (options: {
  readonly at: DateTime.Utc;
  readonly locale: Locale;
  readonly pattern: string;
}) =>
  formatInstant({
    at: options.at,
    format: options.pattern,
    locale: options.locale,
  });

const whenLabel = (options: {
  readonly end: DateTime.Utc;
  readonly locale: Locale;
  readonly start: DateTime.Utc;
}) =>
  `${format({ at: options.start, locale: options.locale, pattern: "l, j E" })} · ${format({ at: options.start, locale: options.locale, pattern: "G:i" })}–${format({ at: options.end, locale: options.locale, pattern: "G:i" })}`;

const answerValues = (value: SessionCard["fieldValues"][number]["value"]) => {
  if (Predicate.isString(value)) {
    return value === "" ? [] : [value];
  }

  if (Predicate.isBoolean(value)) {
    return [];
  }

  return value.filter((item) => item !== "");
};

const encodeSpaceOrder = Schema.encodeOption(
  Schema.fromJsonString(
    Schema.Array(Schema.Tuple([Schema.Finite, Schema.String, Schema.Finite]))
  )
);

const publicSelectAnswers = (card: SessionCard) =>
  card.fieldValues.flatMap((answer) =>
    answer.fieldType === "select" &&
    answer.isPublic &&
    Array.isArray(answer.value)
      ? answer.value.map((value) => ({
          slug: answer.fieldSlug,
          value: String(value),
        }))
      : []
  );

const spaceFilterOf = (stepId: number, location: SessionCard["location"]) => {
  if (stepId === location.spaceId) {
    return String(stepId);
  }

  return stepId === location.parentId ? `venue:${stepId}` : "";
};

const displayName = (person: {
  readonly email: string;
  readonly name: string;
  readonly username: string;
}) => {
  const shown = publicDisplayName(person);

  return shown === "" ? person.username : shown;
};

const hostOf = (card: SessionCard) =>
  card.presenter === null
    ? publicDisplayName({ name: card.session.facilitatorName })
    : displayName(card.presenter);

const crumbsOf = (card: SessionCard) =>
  card.location.sortPath.map((step) => ({
    name: step.name,
    spaceFilter: spaceFilterOf(step.id, card.location),
  }));

type Viewer = Readonly<{
  bookmarked: ReadonlySet<number>;
  configuredWindowIds: readonly number[];
  enrolled: ReadonlySet<number>;
  waiting: ReadonlySet<number>;
}>;

const NO_VIEWER: Viewer = {
  bookmarked: new Set(),
  configuredWindowIds: [],
  enrolled: new Set(),
  waiting: new Set(),
};

const personOf = (user: {
  readonly avatarUrl: string;
  readonly email: string;
  readonly name: string;
  readonly username: string;
}) => ({
  avatarUrl:
    user.avatarUrl === "" ? Option.none<string>() : Option.some(user.avatarUrl),
  name: displayName(user),
});

const availabilityOf = (state: {
  readonly inactiveWhenOngoing: boolean;
  readonly isAvailable: boolean;
  readonly isEnded: boolean;
  readonly isFull: boolean;
  readonly isOngoing: boolean;
  readonly isScheduled: boolean;
  readonly takesEnrollment: boolean;
}): Availability => {
  if (!state.isScheduled) {
    return "proposal";
  }

  if (state.isEnded) {
    return "ended";
  }

  if (state.inactiveWhenOngoing && state.isOngoing) {
    return "in-progress";
  }

  if (!state.takesEnrollment) {
    return "no-enrollment";
  }

  if (!state.isAvailable) {
    return "unavailable";
  }

  return state.isFull ? "full" : "available";
};

const sessionCoverUrl = (options: {
  readonly coverImage: string;
  readonly sessionId: number;
  readonly usePlaceholders: boolean;
}) => {
  if (options.coverImage !== "") {
    return mediaUrl(options.coverImage);
  }

  return options.usePlaceholders ? placeholderCoverUrl(options.sessionId) : "";
};

const sessionView = (options: {
  readonly bookmarks: ReadonlyMap<number, number>;
  readonly card: SessionCard;
  readonly enrollable: (windowIds: readonly number[]) => boolean;
  readonly inactiveWhenOngoing: boolean;
  readonly locale: Locale;
  readonly now: DateTime.Utc;
  readonly translator: Translator;
  readonly usePlaceholders: boolean;
  readonly viewer: Viewer;
}): SessionView => {
  const { card, locale, now, translator, viewer } = options;
  const { session, seats } = card;
  const agenda = card.agendaItem;
  const isScheduled = agenda !== null;

  const isEnded =
    agenda !== null && DateTime.isLessThanOrEqualTo(agenda.endTime, now);

  const isOngoing =
    agenda !== null && DateTime.isLessThanOrEqualTo(agenda.startTime, now);

  const takesEnrollment = isScheduled && session.participantsLimit > 0;

  const isAvailable =
    isScheduled && options.enrollable(seats.eligibleWindowIds);

  const spotsLeft = Math.max(
    0,
    seats.effectiveParticipantsLimit - seats.enrolledCount
  );

  const availability = availabilityOf({
    inactiveWhenOngoing: options.inactiveWhenOngoing,
    isAvailable,
    isEnded,
    isFull: seats.isFull,
    isOngoing,
    isScheduled,
    takesEnrollment,
  });

  const scheduledSeatsLabel =
    seats.enrolledCount > 0
      ? translator.n("%(counter)s free", "%(counter)s free", spotsLeft, {
          counter: spotsLeft,
        })
      : translator.n(
          "%(counter)s seat",
          "%(counter)s seats",
          seats.effectiveParticipantsLimit,
          {
            counter: seats.effectiveParticipantsLimit,
          }
        );

  const seatsLabel = isScheduled
    ? scheduledSeatsLabel
    : translator.n(
        "%(counter)s seat",
        "%(counter)s seats",
        session.participantsLimit,
        {
          counter: session.participantsLimit,
        }
      );

  const offered = isScheduled
    ? []
    : offeredOf({
        parts: card.availabilityParts,
        slots: card.preferredTimeSlots,
      });

  const shownFields = card.fieldValues.filter((answer) => answer.showOnCards);

  const pillRows = shownFields.map((answer) => {
    const values = answerValues(answer.value);
    const glyph = iconNamed(answer.fieldIcon);

    return {
      overflow: values
        .slice(MAX_VISIBLE_PILLS)
        .map((value): FieldPill => ({ icon: glyph, value })),
      visible: values
        .slice(0, MAX_VISIBLE_PILLS)
        .map((value): FieldPill => ({ icon: glyph, value })),
    };
  });

  const selectAnswers = publicSelectAnswers(card);

  const tagCategories = [
    ...selectAnswers.map((answer) => `${answer.slug}:${answer.value}`),
    ...card.trackNames.map((name) => `__track:${name}`),
    ...(card.categoryName === "" ? [] : [`__category:${card.categoryName}`]),
  ].join(";");

  const presenterName = hostOf(card);

  const confirmed = card.participations.filter(
    (seat) => seat.status === "confirmed"
  );

  const spaceOrder = encodeSpaceOrder(
    card.location.sortPath.map((step) => [step.order, step.name, step.id])
  ).pipe(Option.getOrElse(() => "[]"));

  return {
    availability,
    bookmarkCount: options.bookmarks.get(session.id) ?? 0,
    categoryName: card.categoryName,
    coverUrl: sessionCoverUrl({
      coverImage: session.coverImage,
      sessionId: session.id,
      usePlaceholders: options.usePlaceholders,
    }),
    crumbs: crumbsOf(card),
    description: session.description,
    descriptionHtml: renderSafeMarkdown(session.description),
    durationLabel: formatDuration(session.duration),
    effectiveLimit: seats.effectiveParticipantsLimit,
    enrolledCount: seats.enrolledCount,
    fieldAnswers: card.fieldValues.flatMap((answer) => {
      const values = answerValues(answer.value);

      return values.length === 0
        ? []
        : [
            {
              icon: iconNamed(answer.fieldIcon),
              name: answer.fieldName,
              values,
            },
          ];
    }),
    host: presenterName,
    id: session.id,
    isFull: seats.isFull,
    locationLabel: card.location.path,
    minAge: session.minAge,
    overflowPills: pillRows.flatMap((row) => row.overflow),
    overflowSlots: offered
      .slice(1)
      .map(
        (entry) =>
          `${dayLabel({ day: entry.day, format: "l, j E", locale })} ${offeredName({ entry, translator })}`
      ),
    participants: confirmed
      .toSorted((left, right) => left.status.localeCompare(right.status))
      .slice(0, ROSTER_PREVIEW)
      .map((seat) => personOf(seat.user)),
    pills: pillRows.flatMap((row) => row.visible),
    presenter: {
      avatarUrl:
        card.presenter === null || card.presenter.avatarUrl === ""
          ? Option.none()
          : Option.some(card.presenter.avatarUrl),
      name: presenterName,
    },
    requestedSeats: session.participantsLimit,
    roster:
      card.participations.length === 0 &&
      seats.enrolledCount + seats.waitingCount > 0
        ? Option.none()
        : Option.some(
            card.participations
              .toSorted(
                (left, right) =>
                  millis(left.creationTime) - millis(right.creationTime)
              )
              .map((seat) => ({
                createdLabel: format({
                  at: seat.creationTime,
                  locale,
                  pattern: "M j, G:i",
                }),
                person: personOf(seat.user),
                status: seat.status,
              }))
          ),
    seatsLabel,
    slotLabel: Option.match(Option.fromNullishOr(offered[0]), {
      onNone: () => "",
      onSome: (entry) =>
        `${dayLabel({ day: entry.day, format: "D, j M", locale })} ${offeredName({ entry, translator })}`,
    }),
    spaceId: card.location.spaceId === 0 ? "" : String(card.location.spaceId),
    spaceName: card.location.spaceName,
    spaceOrder,
    spotsLeft,
    spotsScarce:
      seats.effectiveParticipantsLimit !== 0 &&
      spotsLeft / seats.effectiveParticipantsLimit < SCARCE_THRESHOLD,
    tagCategories,
    tags: selectAnswers.map((answer) => answer.value).join(","),
    takesEnrollment,
    timing:
      agenda === null
        ? Option.none()
        : Option.some({
            day: format({ at: agenda.startTime, locale, pattern: "Y-m-d" }),
            dayLabel: format({
              at: agenda.startTime,
              locale,
              pattern: "l, j F",
            }),
            endClock: format({ at: agenda.endTime, locale, pattern: "H:i" }),
            endIso: format({ at: agenda.endTime, locale, pattern: "c" }),
            endsAt: millis(agenda.endTime),
            hour: format({ at: agenda.startTime, locale, pattern: "H:i" }),
            sessionEndIso: format({ at: agenda.endTime, locale, pattern: "c" }),
            startClock: format({
              at: agenda.startTime,
              locale,
              pattern: "H:i",
            }),
            startIso: format({ at: agenda.startTime, locale, pattern: "c" }),
            startsAt: millis(agenda.startTime),
            when: whenLabel({
              end: agenda.endTime,
              locale,
              start: agenda.startTime,
            }),
          }),
    title: session.title,
    tracks: card.trackNames,
    userBookmarked: viewer.bookmarked.has(session.id),
    userEnrolled: viewer.enrolled.has(session.id),
    userWaiting: viewer.waiting.has(session.id),
    venueId: card.location.parentId === 0 ? "" : String(card.location.parentId),
    venueName: card.location.parentName,
    waitingCount: seats.waitingCount,
  };
};

const statusPills = (options: {
  readonly canEnroll: boolean;
  readonly isEnded: boolean;
  readonly isLive: boolean;
  readonly isProposalActive: boolean;
  readonly locale: Locale;
  readonly opensAt: DateTime.Utc | null;
  readonly translator: Translator;
}): readonly StatusPill[] => {
  const { translator } = options;
  const pills: StatusPill[] = [];

  if (options.isLive) {
    pills.push({
      classes:
        "bg-teal-100 dark:bg-teal-900/30 text-teal-700 dark:text-teal-400",
      icon: "live",
      label: translator.t("Happening now!"),
    });
  } else if (options.isEnded) {
    pills.push({
      classes:
        "bg-neutral-200 dark:bg-neutral-700/30 text-foreground-secondary",
      icon: "check-circle",
      label: translator.t("Completed"),
    });
  }

  if (options.canEnroll) {
    pills.push({
      classes:
        "bg-coral-100 dark:bg-coral-900/30 text-coral-700 dark:text-coral-400",
      icon: "user-plus",
      label: translator.t("Enrollment Open"),
    });
  } else if (options.opensAt !== null) {
    const opensIso = DateTime.formatIso(options.opensAt);

    pills.push({
      classes:
        "bg-warm-200 dark:bg-warm-800/30 text-warm-700 dark:text-warm-400",
      icon: "clock",
      label: translator.t("Your enrollment opens %(day)s at %(time)s", {
        day: shortDate(options.locale, opensIso),
        time: formatDate({
          format: "G:i",
          locale: options.locale,
          value: opensIso,
        }),
      }),
    });
  }

  if (options.isProposalActive) {
    pills.push({
      classes:
        "bg-amber-100 dark:bg-amber-900/10 text-amber-700 dark:text-amber-400",
      icon: "light-bulb",
      label: translator.t("Proposals Open"),
    });
  }

  if (!options.isLive && !options.isEnded && options.opensAt === null) {
    pills.push({
      classes:
        "bg-warm-200 dark:bg-warm-800/30 text-warm-700 dark:text-warm-400",
      icon: "clock",
      label: translator.t("Upcoming"),
    });
  }

  return pills.slice(0, 2);
};

const icsStamp = (instant: DateTime.Utc) =>
  DateTime.formatIso(instant).replaceAll(/[-:]/gu, "").replace(/\.\d+/u, "");

const googleCalendarUrl = (options: {
  readonly address: string;
  readonly end: DateTime.Utc;
  readonly name: string;
  readonly start: DateTime.Utc;
  readonly url: string;
}) => {
  const params = new URLSearchParams({
    action: "TEMPLATE",
    dates: `${icsStamp(options.start)}/${icsStamp(options.end)}`,
    details: options.url,
    text: options.name,
  });

  if (options.address !== "") {
    params.set("location", options.address);
  }

  return `https://calendar.google.com/calendar/render?${params.toString().replaceAll("+", "%20")}`;
};

const fieldChoices = (
  fields: readonly SessionField[],
  sessions: readonly SessionCard[]
) => {
  const answered = new Map<string, Set<string>>();

  for (const card of sessions) {
    for (const answer of publicSelectAnswers(card)) {
      const values = answered.get(answer.slug) ?? new Set<string>();
      values.add(answer.value);
      answered.set(answer.slug, values);
    }
  }

  return fields.flatMap((field) => {
    const used = answered.get(field.slug) ?? new Set<string>();

    const options = field.options
      .toSorted((left, right) => left.order - right.order || left.id - right.id)
      .map((option) => option.value)
      .filter((value) => used.has(value));

    return options.length > 1
      ? [{ name: field.name, options, slug: field.slug }]
      : [];
  });
};

const distinctSorted = (values: readonly string[]) =>
  [...new Set(values.filter((value) => value !== ""))].toSorted();

const atLeastTwo = (values: readonly string[]) =>
  values.length > 1 ? values : [];

const compareLocations = (
  left: SessionCard["location"],
  right: SessionCard["location"]
) => {
  const length = Math.min(left.sortPath.length, right.sortPath.length);

  for (let index = 0; index < length; index += 1) {
    const one = left.sortPath[index];
    const other = right.sortPath[index];

    if (one !== undefined && other !== undefined) {
      if (one.order !== other.order) {
        return one.order - other.order;
      }

      if (one.name !== other.name) {
        return one.name < other.name ? -1 : 1;
      }

      if (one.id !== other.id) {
        return one.id - other.id;
      }
    }
  }

  return (
    left.sortPath.length - right.sortPath.length || left.spaceId - right.spaceId
  );
};

const spaceChoices = (options: {
  readonly allRooms: string;
  readonly sessions: readonly SessionCard[];
}) => {
  const rooms = new Map<number, SessionCard["location"]>();

  for (const card of options.sessions) {
    if (card.location.spaceId !== 0 && !rooms.has(card.location.spaceId)) {
      rooms.set(card.location.spaceId, card.location);
    }
  }

  let group;
  const choices: { label: string; value: string }[] = [];

  for (const location of [...rooms.values()].toSorted(compareLocations)) {
    if (location.parentId === 0) {
      group = undefined;
    } else if (group !== location.parentId) {
      group = location.parentId;
      choices.push({
        label: `${location.parentName} — ${options.allRooms}`,
        value: `venue:${location.parentId}`,
      });
    }

    choices.push({
      label:
        location.parentName === ""
          ? location.spaceName
          : `${location.parentName} — ${location.spaceName}`,
      value: String(location.spaceId),
    });
  }

  return { choices, roomCount: rooms.size };
};

const readViewer = Effect.fn("EventPage.readViewer")(
  function* readViewer(options: {
    readonly context: RequestContext;
    readonly eventId: EventPage["event"]["id"];
    readonly isCompact: boolean;
    readonly windowIds: readonly EnrollmentConfig["id"][];
  }) {
    const { context, eventId, windowIds } = options;

    if (Option.isNone(context.viewer)) {
      return NO_VIEWER;
    }

    const viewer = context.viewer.value;
    const userId = UserId.make(viewer.id);
    const users = yield* UserDirectory;
    const participations = yield* ParticipationStore;
    const bookmarks = yield* BookmarkStore;
    const windows = yield* EnrollmentConfigStore;

    const companions = yield* users.companionsOf(userId);

    const seats = yield* participations.listForUsersInEvent({
      eventId,
      userIds: [userId, ...companions.map((companion) => companion.id)],
    });

    const bookmarked = options.isCompact
      ? yield* bookmarks.bookmarkedSessionIds({ eventId, userId })
      : [];

    const domain = viewer.email.split("@")[1] ?? "";

    const configured = [
      ...(yield* windows.userAllowances({
        emails: viewer.email === "" ? [] : [viewer.email],
        enrollmentConfigIds: windowIds,
      })),
      ...(yield* windows.domainAllowances({
        domains: domain === "" ? [] : [domain],
        enrollmentConfigIds: windowIds,
      })),
    ];

    const viewerState: Viewer = {
      bookmarked: new Set(bookmarked),
      configuredWindowIds: configured.length === 0 ? [] : windowIds,
      enrolled: new Set(
        seats
          .filter((seat) => seat.status === "confirmed")
          .map((seat) => seat.sessionId)
      ),
      waiting: new Set(
        seats
          .filter((seat) => seat.status === "waiting")
          .map((seat) => seat.sessionId)
      ),
    };

    return viewerState;
  }
);

const windowRules = (window: EnrollmentConfig) => ({
  ...window,
  pk: window.id,
});

const linkPreviewOf = (options: {
  readonly eventCover: string;
  readonly eventName: string;
  readonly eventDescription: string;
  readonly search: string;
  readonly sessions: readonly SessionView[];
}) => {
  const raw = new URLSearchParams(options.search).get("session") ?? "";

  const session = /^\d+$/u.test(raw)
    ? options.sessions.find((candidate) => candidate.id === Number(raw))
    : undefined;

  if (session === undefined) {
    return {
      description: markdownSummary(options.eventDescription),
      image: options.eventCover,
      title: "",
    };
  }

  const parts = [
    ...Option.toArray(session.timing.pipe(Option.map((timing) => timing.when))),
    ...(session.locationLabel === "" ? [] : [`— ${session.locationLabel}`]),
    ...(session.host === "" || session.presenter.name === ""
      ? []
      : [`· ${session.presenter.name}`]),
    ...(session.description === ""
      ? []
      : [`| ${markdownSummary(session.description)}`]),
  ];

  return {
    description: parts.join(" "),
    image: session.coverUrl.startsWith("/media/")
      ? session.coverUrl
      : options.eventCover,
    title: `${session.title} • ${options.eventName}`,
  };
};

const seatRules = (options: {
  readonly now: DateTime.Utc;
  readonly viewer: Viewer;
  readonly windows: readonly EnrollmentConfig[];
}) => {
  const { now, windows } = options;

  const access = viewerAccess({
    configuredWindowIds: options.viewer.configuredWindowIds,
    now,
    windows: windows.map(windowRules),
  });

  const activeWindows = windows.filter(
    (window) =>
      DateTime.isLessThan(window.startTime, now) &&
      DateTime.isLessThan(now, window.endTime)
  );

  return {
    access,
    activeWindows,
    enrollable: (windowIds: readonly number[]) =>
      accessSeats({ access, windowIds }),
    inactiveWhenOngoing: activeWindows.some((window) => window.limitToEndTime),
  };
};

const buildFlags = Effect.fn("EventPage.buildFlags")(
  function* buildFlags(options: {
    readonly context: RequestContext;
    readonly page: EventPage;
  }) {
    const { context, page } = options;
    const { translator } = context;
    const { locale } = translator;
    const { event } = page;
    const now = DateTime.makeUnsafe(context.now.epochMillis);

    const viewer = yield* readViewer({
      context,
      eventId: event.id,
      isCompact: page.isCompact,
      windowIds: page.enrollmentWindows.map((window) => window.id),
    });

    const { access, activeWindows, enrollable, inactiveWhenOngoing } =
      seatRules({ now, viewer, windows: page.enrollmentWindows });

    const bookmarkCounts = new Map(
      page.bookmarkCounts.map((row) => [row.sessionId, row.count])
    );

    const sessions = page.sessions.map((card) =>
      sessionView({
        bookmarks: bookmarkCounts,
        card,
        enrollable,
        inactiveWhenOngoing,
        locale,
        now,
        translator,
        usePlaceholders: event.useSessionCoverPlaceholders,
        viewer,
      })
    );

    const booked: readonly Booked[] = page.sessions.flatMap((card) =>
      card.agendaItem === null
        ? []
        : [
            {
              end: card.agendaItem.endTime,
              id: card.session.id,
              isEnded: DateTime.isLessThanOrEqualTo(
                card.agendaItem.endTime,
                now
              ),
              location: card.location,
              start: card.agendaItem.startTime,
              title: card.session.title,
            },
          ]
    );

    const cardDays = page.isCompact
      ? []
      : buildCardDays({ locale, sessions: booked });

    const view =
      page.isCompact && context.url.searchParams.get("view") === "rooms"
        ? "rooms"
        : "list";

    const layout = page.isCompact
      ? {
          _tag: "Compact" as const,
          days: buildLedger({ locale, sessions: booked }),
          rooms:
            view === "rooms"
              ? buildRoomGrid({ locale, sessions: booked })
              : NO_ROOMS,
        }
      : {
          _tag: "Cards" as const,
          days: cardDays,
          slotCount: cardDays.reduce((sum, day) => sum + day.slots.length, 0),
        };

    const isLive =
      DateTime.isLessThan(event.startTime, now) &&
      DateTime.isLessThan(now, event.endTime);

    const isEnded = DateTime.isLessThan(event.endTime, now);

    const isProposalActive =
      event.proposalStartTime !== null &&
      event.proposalEndTime !== null &&
      DateTime.isLessThanOrEqualTo(event.proposalStartTime, now) &&
      DateTime.isLessThanOrEqualTo(now, event.proposalEndTime);

    const pendingCards =
      context.hasPanelAccess && isProposalActive
        ? yield* (yield* SessionStore).listProposalCards({
            eventId: event.id,
            now,
            presenterId: null,
          })
        : [];

    const pendingProposals = pendingCards
      .filter((card) => card.session.status === "pending")
      .map((card) =>
        sessionView({
          bookmarks: bookmarkCounts,
          card,
          enrollable: () => false,
          inactiveWhenOngoing: false,
          locale,
          now,
          translator,
          usePlaceholders: event.useSessionCoverPlaceholders,
          viewer,
        })
      );

    const startIso = DateTime.formatIso(event.startTime);
    const endIso = DateTime.formatIso(event.endTime);

    const dated = (value: string, pattern: string) =>
      formatDate({ format: pattern, locale, value });

    const addressLines = event.address
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line !== "");

    const addressInline = addressLines.join(", ");
    const eventPath = `/event/${event.slug}/`;

    const spaces = spaceChoices({
      allRooms: translator.t("all rooms"),
      sessions: page.sessions,
    });

    const minAges = [
      ...new Set(page.sessions.map((card) => card.session.minAge)),
    ];

    const scheduledSessions = sessions.flatMap((session) =>
      Option.isSome(session.timing) ? [session] : []
    );

    const flags: EventPageFlags = {
      choices: {
        categories: atLeastTwo(
          distinctSorted(page.sessions.map((card) => card.categoryName))
        ),
        days: distinctSorted(
          scheduledSessions.flatMap((session) =>
            Option.toArray(
              session.timing.pipe(Option.map((timing) => timing.day))
            )
          )
        ).map((day) => ({
          label:
            scheduledSessions
              .find((session) =>
                session.timing.pipe(
                  Option.exists((timing) => timing.day === day)
                )
              )
              ?.timing.pipe(
                Option.map((timing) => timing.dayLabel),
                Option.getOrElse(() => day)
              ) ?? day,
          value: day,
        })),
        hosts: distinctSorted(page.sessions.map(hostOf)).toSorted(
          (left, right) => left.localeCompare(right)
        ),
        hours: distinctSorted(
          scheduledSessions.flatMap((session) =>
            Option.toArray(
              session.timing.pipe(Option.map((timing) => timing.hour))
            )
          )
        ),
        minAges: minAges
          .filter((age) => age > 0)
          .toSorted((left, right) => left - right),
        minAgesDistinct: minAges.length,
        spaces: spaces.roomCount > 1 ? spaces.choices : [],
        tagFields: fieldChoices(page.filterFields, page.sessions),
        tracks: atLeastTwo(
          distinctSorted(page.sessions.flatMap((card) => card.trackNames))
        ),
      },
      enrolledSessions: scheduledSessions.flatMap((session) =>
        session.userEnrolled
          ? [
              {
                id: session.id,
                title: session.title,
                when: Option.match(session.timing, {
                  onNone: () => "",
                  onSome: (timing) => timing.when,
                }),
              },
            ]
          : []
      ),
      enrollmentNotices: activeWindows.flatMap((window) =>
        window.bannerText === "" ? [] : [window.bannerText]
      ),
      hasEnrollableSessions: sessions.some(
        (session) => session.takesEnrollment
      ),
      hero: {
        addressLines,
        addressQuery: encodeURIComponent(addressInline),
        coverButtonsAtBottom: context.sphere.eventCoverButtonsAtBottom,
        coverUrl: event.coverImage === "" ? "" : mediaUrl(event.coverImage),
        dates: {
          endIso: dated(endIso, "c"),
          endShort: shortDate(locale, endIso),
          endTime: dated(endIso, "G:i"),
          isSameDay: dated(startIso, "Y-m-d") === dated(endIso, "Y-m-d"),
          startDay: dated(startIso, "l, j E"),
          startIso: dated(startIso, "c"),
          startShort: shortDate(locale, startIso),
          startTime: dated(startIso, "G:i"),
        },
        descriptionHtml: renderSafeMarkdown(event.description),
        googleCalendarUrl: googleCalendarUrl({
          address: addressInline,
          end: event.endTime,
          name: event.name,
          start: event.startTime,
          url: `${context.scheme}//${context.host}${eventPath}`,
        }),
        icsUrl: `${eventPath}calendar.ics`,
        isEnded,
        isLive,
        isProposalActive,
        isUnlisted: event.visibility === "unlisted",
        mapsUrl: "",
        name: event.name,
        printUrl: `${eventPath}print/`,
        proposeUrl: `${eventPath}propose/`,
        scheduledCount: sessions.length,
        slug: event.slug,
        statusPills: statusPills({
          canEnroll: canEnrollNow(access),
          isEnded,
          isLive,
          isProposalActive,
          locale,
          opensAt: access.opensAt,
          translator,
        }),
        useParticipantsLabel: event.useParticipantsLabel,
      },
      layout,
      linkPreview: linkPreviewOf({
        eventCover: event.coverImage === "" ? "" : mediaUrl(event.coverImage),
        eventDescription: event.description,
        eventName: event.name,
        search: context.url.search,
        sessions,
      }),
      locale,
      loginUrl: "/crowd/auth0/do/login",
      now: context.now.epochMillis,
      ownProposals: [],
      pendingProposals,
      pendingWizard: context.viewer.pipe(
        Option.exists(
          (found) => found.isSuperuser === 1 && found.sphereRole === null
        )
      ),
      query: context.url.search,
      sessions,
      signedIn: Option.isSome(context.viewer),
      view,
    };

    return flags;
  }
);

export const loadEventPage = Effect.fn("EventPage.load")(
  function* loadEventPage(context: RequestContext, slug: string) {
    const page = yield* readEventPage.handler({ slug }).pipe(
      Effect.provideService(CurrentSphere, {
        domain: context.sphere.domain,
        id: SphereId.make(context.sphere.id),
        name: context.sphere.name,
      }),
      Effect.asSome,
      Effect.catchTag("NotFound", () => Effect.succeedNone)
    );

    if (Option.isNone(page)) {
      return Option.none<EventPageFlags>();
    }

    return Option.some(yield* buildFlags({ context, page: page.value }));
  }
);

export const loadEventSession = Effect.fn("EventPage.loadSession")(
  function* loadEventSession(
    context: RequestContext,
    request: Readonly<{ sessionId: number; slug: string }>
  ) {
    const found = yield* readEventSessionPage(request).pipe(
      Effect.provideService(CurrentSphere, {
        domain: context.sphere.domain,
        id: SphereId.make(context.sphere.id),
        name: context.sphere.name,
      }),
      Effect.asSome,
      Effect.catchTag("NotFound", () => Effect.succeedNone)
    );

    if (Option.isNone(found)) {
      return Option.none<SessionView>();
    }

    const { card, enrollmentWindows, event } = found.value;
    const { translator } = context;
    const now = DateTime.makeUnsafe(context.now.epochMillis);

    const viewer = yield* readViewer({
      context,
      eventId: event.id,
      isCompact: false,
      windowIds: enrollmentWindows.map((window) => window.id),
    });

    const bookmark = yield* (yield* BookmarkStore).sessionState({
      eventId: event.id,
      sessionId: card.session.id,
      userId: Option.match(context.viewer, {
        onNone: () => null,
        onSome: (signedIn) => UserId.make(signedIn.id),
      }),
    });

    const { enrollable, inactiveWhenOngoing } = seatRules({
      now,
      viewer,
      windows: enrollmentWindows,
    });

    return Option.some(
      sessionView({
        bookmarks: new Map([[card.session.id, bookmark.count]]),
        card,
        enrollable,
        inactiveWhenOngoing,
        locale: translator.locale,
        now,
        translator,
        usePlaceholders: event.useSessionCoverPlaceholders,
        viewer: {
          ...viewer,
          bookmarked: bookmark.bookmarked
            ? new Set([card.session.id])
            : new Set(),
        },
      })
    );
  }
);
