import {
  Array as Arr,
  Clock,
  Duration,
  Effect,
  Equivalence,
  Option,
  Predicate,
  Schedule,
  Schema,
  Stream,
  Tuple,
} from "effect";
import { Command, Component, Subscription } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";

import { translator } from "../../../../ui/i18n.js";
import { comboboxInputId, shownOptions } from "../../../event-page/combobox.js";
import {
  EMPTY_FILTERS,
  clearChip,
  isFilterParam,
  isFiltering,
  parseAge,
  parseFilters,
  serializeFilters,
} from "../../../event-page/filters.js";
import type { ComboboxId, FilterState } from "../../../event-page/filters.js";
import type { ScheduleView, SessionView } from "../../../event-page/flags.js";
import { sessionParam, viewParam } from "../../../event-page/schedule-state.js";
import { foldDateOf } from "./dom-schedule.js";
import { startEnhancements } from "./enhancements.js";
import {
  BlurActive,
  CloseDialog,
  Focus,
  LoadHref,
  PatchBookmark,
  PatchSeat,
  Project,
  PushQuery,
  ReadClock,
  ReadEnrollFooter,
  ReadRoster,
  ReadSession,
  ReplaceQuery,
  ScrollTo,
  SelectInputText,
  SettleComboboxFocus,
  ShowDialog,
  SubmitFooterChoice,
  SwapSchedule,
  ToggleBookmark,
} from "./island-commands.js";
import type { QueryUpdate } from "./island-commands.js";
import {
  Enrollment,
  ScheduleIslandMessage,
  ScheduleIslandModel,
  ScheduleIslandProps,
} from "./island-model.js";
import type { FoldDay } from "./island-model.js";
import type { SessionDialog } from "./modal.js";
import { withViewerSeat } from "./optimistic-seat.js";
import { FilterToolbar, NoResults } from "./toolbar.js";

type Model = typeof ScheduleIslandModel.Type;

type Props = typeof ScheduleIslandProps.Type;

type Message = typeof ScheduleIslandMessage.Type;

type Cmd = Command.Command<Message | Component.Noop>;

type Plan = Readonly<{ commands: readonly Cmd[]; model: Model }>;

const plan = (model: Model, commands: readonly Cmd[] = []): Plan => ({
  commands,
  model,
});

export const finishedDays = (
  days: readonly (typeof FoldDay.Type)[],
  now: number
) => {
  if (days.length < 2) {
    return [];
  }

  const ended = days.filter((day) => day.endsAt <= now);

  return ended.length === days.length ? [] : ended.map((day) => day.date);
};

const filterUpdates = (
  props: Props,
  filters: FilterState
): readonly (typeof QueryUpdate.Type)[] =>
  serializeFilters({ choices: props.choices, filters }).map(
    ([name, value]) => [name, value] as const
  );

const withFilters = (
  options: Readonly<{
    extra?: readonly Cmd[];
    filters: FilterState;
    model: Model;
    props: Props;
  }>
): Plan =>
  plan({ ...options.model, filters: options.filters }, [
    ReplaceQuery.make({
      updates: filterUpdates(options.props, options.filters),
    }),
    ...(options.extra ?? []),
  ]);

const sameFilterPairs = Arr.makeEquivalence(
  Tuple.makeEquivalence([
    Equivalence.strictEqual<string>(),
    Equivalence.strictEqual<string | null>(),
  ])
);

const sameFilters = (props: Props, left: FilterState, right: FilterState) =>
  sameFilterPairs(
    serializeFilters({ choices: props.choices, filters: left }),
    serializeFilters({ choices: props.choices, filters: right })
  );

const toggled = (values: readonly string[], value: string) =>
  values.includes(value)
    ? values.filter((candidate) => candidate !== value)
    : [...values, value];

const closeCombobox = (model: Model): Model => ({
  ...model,
  combobox: Option.none(),
});

const isComboboxOpen = (model: Model, id: ComboboxId) =>
  model.combobox.pipe(Option.exists((open) => open.id === id));

const allOptions = (props: Props, id: ComboboxId) =>
  shownOptions({ choices: props.choices, id, query: Option.none() });

const commitOption = (
  options: Readonly<{
    id: ComboboxId;
    model: Model;
    props: Props;
    value: string;
  }>
): Plan => {
  const { id, model, props, value } = options;

  const active = allOptions(props, id).findIndex(
    (choice) => choice.value === value
  );

  return withFilters({
    extra: [SettleComboboxFocus.make({ selector: `#${comboboxInputId(id)}` })],
    filters: { ...model.filters, [id]: toggled(model.filters[id], value) },
    model: {
      ...model,
      combobox: Option.some({ active, id, query: Option.none() }),
    },
    props,
  });
};

const openCombobox = (model: Model, props: Props, id: ComboboxId): Model => ({
  ...model,
  combobox: Option.some({
    active: allOptions(props, id).findIndex((choice) =>
      model.filters[id].includes(choice.value)
    ),
    id,
    query: Option.none(),
  }),
});

const closePanel = (model: Model): Plan =>
  plan({ ...closeCombobox(model), isPanelOpen: false }, [
    Focus.make({ selector: "#filter-toggle" }),
  ]);

const moveActive = (
  options: Readonly<{
    delta: number;
    id: ComboboxId;
    model: Model;
    props: Props;
  }>
): Plan => {
  const { delta, id, model, props } = options;

  const open = model.combobox.pipe(
    Option.filter((current) => current.id === id)
  );

  if (Option.isNone(open)) {
    const shown = allOptions(props, id);

    return plan({
      ...model,
      combobox: Option.some({
        active: delta > 0 ? 0 : shown.length - 1,
        id,
        query: Option.none(),
      }),
    });
  }

  const shown = shownOptions({
    choices: props.choices,
    id,
    query: open.value.query,
  });

  if (shown.length === 0) {
    return plan(model);
  }

  const current = open.value.active;
  const first = delta > 0 ? 0 : shown.length - 1;

  const next =
    current === -1 ? first : (current + delta + shown.length) % shown.length;

  return plan({
    ...model,
    combobox: Option.some({ ...open.value, active: next }),
  });
};

const pressedKey = (
  options: Readonly<{ id: ComboboxId; key: string; model: Model; props: Props }>
): Plan => {
  const { id, key, model, props } = options;

  const open = model.combobox.pipe(
    Option.filter((current) => current.id === id)
  );

  if (key === "ArrowDown" || key === "ArrowUp") {
    return moveActive({
      delta: key === "ArrowDown" ? 1 : -1,
      id,
      model,
      props,
    });
  }

  if (key === "Escape") {
    return Option.isSome(open) ? plan(closeCombobox(model)) : closePanel(model);
  }

  if (key === "Enter" && Option.isSome(open)) {
    const shown = shownOptions({
      choices: props.choices,
      id,
      query: open.value.query,
    });

    const soleRow = shown.length === 1 ? shown[0] : undefined;

    const row = open.value.active === -1 ? soleRow : shown[open.value.active];

    return row === undefined
      ? plan(closeCombobox(model))
      : commitOption({ id, model, props, value: row.value });
  }

  return plan(model);
};

const enrollmentFor = (
  props: Props,
  session: SessionView
): typeof Enrollment.Type => {
  if (props.signedIn) {
    return Enrollment.Loading({ sessionId: session.id });
  }

  const canEnrollNow =
    session.availability === "available" || session.availability === "full";

  return session.takesEnrollment && canEnrollNow
    ? Enrollment.SignInToEnroll({
        href: `${props.loginUrl}?next=/event/${props.slug}/%3Fsession%3D${session.id}`,
      })
    : Enrollment.NotAvailable();
};

const footerCommands = (props: Props, sessionId: number): readonly Cmd[] =>
  props.signedIn ? [ReadEnrollFooter.make({ sessionId })] : [];

const rosterCommands = (props: Props, session: SessionView): readonly Cmd[] =>
  Option.isNone(session.roster)
    ? [
        ReadRoster.make({
          locale: props.locale,
          sessionId: session.id,
          slug: props.slug,
        }),
      ]
    : [];

const presentSession = (
  options: Readonly<{
    animate: boolean;
    model: Model;
    props: Props;
    session: SessionView;
  }>
): Plan => {
  const { model, props, session } = options;

  return plan(
    {
      ...model,
      enrollment: enrollmentFor(props, session),
      openSession: Option.some(session.id),
      shown: Option.some(session),
    },
    [
      ShowDialog.make({ animate: options.animate, sessionId: session.id }),
      ...rosterCommands(props, session),
      ...footerCommands(props, session.id),
    ]
  );
};

const openSessionDialog = (
  options: Readonly<{ model: Model; props: Props; sessionId: number }>
): Plan => {
  const { model, props, sessionId } = options;

  const cached = model.shown.pipe(
    Option.filter((session) => session.id === sessionId)
  );

  if (Option.isSome(cached)) {
    return presentSession({
      animate: true,
      model,
      props,
      session: cached.value,
    });
  }

  return plan({ ...model, openSession: Option.some(sessionId) }, [
    ReadSession.make({ sessionId, slug: props.slug }),
  ]);
};

const closeSessionDialog = (model: Model): Plan =>
  Option.match(model.openSession, {
    onNone: () => plan(model),
    onSome: (sessionId) =>
      plan({ ...model, openSession: Option.none() }, [
        CloseDialog.make({ sessionId }),
      ]),
  });

const closeAndForget = (model: Model): Plan => {
  const closed = closeSessionDialog(model);

  return plan(closed.model, [
    ...closed.commands,
    ReplaceQuery.make({ updates: [["session", null]] }),
  ]);
};

const paramKeys = (name: string): readonly string[] => {
  if (name.startsWith("tag-")) {
    return ["tags"];
  }

  if (name === "hide-ended") {
    return ["hideEnded"];
  }

  return name === "age-min" ? ["ageMin"] : [name];
};

const isKnownSession = (sessionId: number) =>
  document.querySelector(
    `#schedule-region .session[data-session-id="${String(sessionId)}"]`
  ) !== null;

const sameSearch = (
  options: Readonly<{ model: Model; props: Props; search: string }>
): Plan => {
  const { model, props, search } = options;
  const names = [...new URLSearchParams(search).keys()];
  const filterNames = names.filter(isFilterParam);

  const linked: FilterState =
    filterNames.length === 0
      ? model.filters
      : {
          ...model.filters,
          ...parseFilters({
            choices: props.choices,
            search,
            showBookmarked: props.showBookmarked,
          }),
          ...Object.fromEntries(
            Object.entries(model.filters).filter(
              ([key]) =>
                !filterNames.some((name) => paramKeys(name).includes(key))
            )
          ),
        };

  const opened = Option.filter(sessionParam(search), isKnownSession);

  const afterFilters =
    filterNames.length === 0
      ? plan(model)
      : withFilters({ filters: linked, model: closeCombobox(model), props });

  if (Option.isSome(opened)) {
    const shown = openSessionDialog({
      model: afterFilters.model,
      props,
      sessionId: opened.value,
    });

    return plan(shown.model, [
      ...afterFilters.commands,
      PushQuery.make({ updates: [["session", String(opened.value)]] }),
      ...shown.commands,
    ]);
  }

  if (Option.isSome(afterFilters.model.openSession) && filterNames.length > 0) {
    const closed = closeAndForget(afterFilters.model);

    return plan(closed.model, [...afterFilters.commands, ...closed.commands]);
  }

  return afterFilters;
};

const switchedView = (
  options: Readonly<{ model: Model; props: Props; view: ScheduleView }>
): Plan => {
  const { model, props, view } = options;

  return props.isCompact && model.view !== view
    ? plan({ ...model, isSwapping: true }, [
        PushQuery.make({
          updates: [
            ["view", view === "rooms" ? "rooms" : null],
            ...filterUpdates(props, model.filters),
          ],
        }),
        SwapSchedule.make({ view }),
      ])
    : plan(model);
};

const unfoldFor = (model: Model, hash: string): Model => {
  if (!hash.startsWith("#slot-")) {
    return model;
  }

  const target = document.querySelector<HTMLElement>(hash);
  const day = target?.closest<HTMLElement>("[data-schedule-day]")?.dataset.day;

  return day === undefined
    ? model
    : { ...model, folded: model.folded.filter((date) => date !== day) };
};

const clickedSamePageLink = (
  options: Readonly<{
    hash: string;
    model: Model;
    props: Props;
    search: string;
  }>
): Plan => {
  const { hash, model, props, search } = options;
  const params = new URLSearchParams(search);
  const names = [...params.keys()];

  const handled = names.every(
    (name) => isFilterParam(name) || name === "session" || name === "view"
  );

  if (!handled) {
    return plan(model, [LoadHref.make({ href: `${search}${hash}` })]);
  }

  const onlyView = params.has("view") && names.length === 1;

  const viewed = onlyView
    ? switchedView({
        model,
        props,
        view: viewParam({ isCompact: true, search }),
      })
    : plan(model);

  const searched =
    names.length === 0 || onlyView
      ? plan(viewed.model)
      : sameSearch({ model: viewed.model, props, search });

  return plan(unfoldFor(searched.model, hash), [
    ...viewed.commands,
    ...searched.commands,
    ...(hash === "" ? [] : [ScrollTo.make({ selector: hash })]),
  ]);
};

const changedUrl = (
  options: Readonly<{ model: Model; props: Props; search: string }>
): Plan => {
  const { model, props, search } = options;

  const filters = parseFilters({
    choices: props.choices,
    search,
    showBookmarked: props.showBookmarked,
  });

  const filtered = sameFilters(props, filters, model.filters)
    ? model
    : { ...model, filters };

  const view = viewParam({ isCompact: props.isCompact, search });

  const viewed =
    view === model.view
      ? plan(filtered)
      : plan({ ...filtered, isSwapping: true }, [SwapSchedule.make({ view })]);

  const wanted = Option.filter(sessionParam(search), isKnownSession);

  if (
    Option.getOrElse(wanted, () => -1) ===
    Option.getOrElse(model.openSession, () => -1)
  ) {
    return viewed;
  }

  const next = Option.match(wanted, {
    onNone: () => closeSessionDialog(viewed.model),
    onSome: (sessionId) =>
      openSessionDialog({ model: viewed.model, props, sessionId }),
  });

  return plan(next.model, [...viewed.commands, ...next.commands]);
};

const projection = (model: Model) => ({
  filters: model.filters,
  folded: model.folded,
  now: model.now,
  roomsDay: model.roomsDay,
});

const needsProjection = (before: Model, after: Model) =>
  before.filters !== after.filters ||
  before.folded !== after.folded ||
  before.now !== after.now ||
  before.roomsDay !== after.roomsDay;

const settle = (before: Model, next: Plan) =>
  needsProjection(before, next.model)
    ? [...next.commands, Project.make(projection(next.model))]
    : next.commands;

const seatState = (model: Model, sessionId: number) =>
  Predicate.isTagged(model.enrollment, "Seat") &&
  model.enrollment.state.sessionId === sessionId
    ? Option.some(model.enrollment.state)
    : Option.none();

const holds = (
  footer: Readonly<{
    actions: Readonly<{ badge: Readonly<{ label: string }> | null }> | null;
  }>,
  label: string
) => footer.actions?.badge?.label === label;

const updateShown = (
  model: Model,
  sessionId: number,
  change: (session: SessionView) => SessionView
): Model => ({
  ...model,
  shown: model.shown.pipe(
    Option.map((session) =>
      session.id === sessionId ? change(session) : session
    )
  ),
});

type Update = (model: Model, props: Props, message: Message) => Plan;

const updateEventPage: Update = (model, props, message) =>
  ScheduleIslandMessage.match(message, {
    BlurredCombobox: ({ id }) =>
      isComboboxOpen(model, id) ? plan(closeCombobox(model)) : plan(model),
    ChangedAge: ({ value }) =>
      withFilters({
        filters: {
          ...model.filters,
          age: Option.match(parseAge(value), {
            onNone: () => "",
            onSome: String,
          }),
        },
        model,
        props,
      }),
    ChangedSearch: ({ value }) =>
      withFilters({ filters: { ...model.filters, q: value }, model, props }),
    ChangedSelect: ({ id, value }) =>
      withFilters({ filters: { ...model.filters, [id]: value }, model, props }),
    ChangedTag: ({ slug, value }) =>
      withFilters({
        filters: {
          ...model.filters,
          tags: [
            ...model.filters.tags.filter((tag) => tag.slug !== slug),
            ...(value === "" ? [] : [{ slug, value }]),
          ],
        },
        model,
        props,
      }),
    ChangedUrl: ({ search }) => changedUrl({ model, props, search }),
    ChangedViewport: ({ isNarrow }) => plan({ ...model, isNarrow }),
    ClickedApplyFilters: () => closePanel(model),
    ClickedBookmark: ({ bookmarked, count, sessionId }) =>
      model.bookmarking.includes(sessionId)
        ? plan(model)
        : plan({ ...model, bookmarking: [...model.bookmarking, sessionId] }, [
            PatchBookmark.make({
              ...projection(model),
              bookmarked: !bookmarked,
              count: Math.max(0, count + (bookmarked ? -1 : 1)),
              sessionId,
            }),
            ToggleBookmark.make({
              ...projection(model),
              bookmarked,
              count,
              sessionId,
            }),
          ]),
    ClickedClearAll: () =>
      withFilters({
        filters: EMPTY_FILTERS,
        model: { ...closeCombobox(model), isPanelOpen: false },
        props,
      }),
    ClickedCloseFilters: () => closePanel(model),
    ClickedCombobox: ({ id }) =>
      isComboboxOpen(model, id)
        ? plan(model)
        : plan(openCombobox(model, props, id), [
            SelectInputText.make({ selector: `#${comboboxInputId(id)}` }),
          ]),
    ClickedComboboxToggle: ({ id }) =>
      plan(
        isComboboxOpen(model, id)
          ? closeCombobox(model)
          : openCombobox(model, props, id),
        [Focus.make({ selector: `#${comboboxInputId(id)}` })]
      ),
    ClickedDayFold: ({ date }) =>
      plan({
        ...model,
        folded: model.folded.includes(date)
          ? model.folded.filter((candidate) => candidate !== date)
          : [...model.folded, date],
      }),
    ClickedFiltersToggle: () =>
      model.isPanelOpen
        ? plan({ ...closeCombobox(model), isPanelOpen: false })
        : plan(
            { ...model, isPanelOpen: true },
            model.isNarrow ? [Focus.make({ selector: "#filter-close" })] : []
          ),
    ClickedFooterChoice: ({ sessionId }) =>
      Option.match(seatState(model, sessionId), {
        onNone: () => plan(model),
        onSome: (state) =>
          state.footer.actions === null || state.busy
            ? plan(model)
            : plan(
                {
                  ...model,
                  enrollment: Enrollment.Seat({
                    state: {
                      ...state,
                      busy: true,
                      error: "",
                      unconfirmed: model.shown,
                    },
                  }),
                  shown: model.shown.pipe(
                    Option.map((session) =>
                      session.id === sessionId
                        ? withViewerSeat({
                            choice: state.footer.actions?.submitValue ?? "",
                            session,
                            viewer: state.viewer,
                          })
                        : session
                    )
                  ),
                },
                [
                  SubmitFooterChoice.make({
                    confirm: state.footer.actions.confirm,
                    locale: props.locale,
                    sessionId: state.sessionId,
                    value: state.footer.actions.submitValue,
                    viewerId: state.viewerId,
                  }),
                ]
              ),
      }),
    ClickedOutsideFilters: () =>
      model.isPanelOpen || Option.isSome(model.combobox)
        ? plan({ ...closeCombobox(model), isPanelOpen: false })
        : plan(model),
    ClickedRemoveChip: ({ chip }) =>
      withFilters({
        filters: clearChip(model.filters, chip),
        model: { ...closeCombobox(model), isPanelOpen: false },
        props,
      }),
    ClickedSamePageLink: ({ hash, search }) =>
      clickedSamePageLink({ hash, model, props, search }),
    ClosedSessionDialog: () => closeAndForget(model),
    FailedReadEnrollFooter: ({ sessionId }) =>
      Predicate.isTagged(model.enrollment, "Loading") &&
      model.enrollment.sessionId === sessionId
        ? plan({ ...model, enrollment: Enrollment.NotAvailable() })
        : plan(model),
    FailedReadSession: ({ sessionId }) =>
      Option.contains(model.openSession, sessionId)
        ? plan({ ...model, openSession: Option.none() }, [
            ReplaceQuery.make({ updates: [["session", null]] }),
          ])
        : plan(model),
    FailedSubmitEnrollments: ({ error, footer, sessionId }) =>
      Option.match(seatState(model, sessionId), {
        onNone: () => plan(model),
        onSome: (state) =>
          plan({
            ...model,
            enrollment: Enrollment.Seat({
              state: {
                ...state,
                busy: false,
                error,
                footer: footer ?? state.footer,
                notice: "",
                unconfirmed: Option.none(),
              },
            }),
            shown: Option.orElse(state.unconfirmed, () => model.shown),
          }),
      }),
    FocusedGuard: ({ selector }) => plan(model, [Focus.make({ selector })]),
    GotEnrollFooter: (event) =>
      Predicate.isTagged(model.enrollment, "Loading") &&
      model.enrollment.sessionId === event.sessionId
        ? plan({
            ...model,
            enrollment: Enrollment.Seat({
              state: {
                busy: false,
                error: "",
                eventSlug: event.eventSlug,
                footer: event.footer,
                notice: "",
                sessionId: event.sessionId,
                unconfirmed: Option.none(),
                viewer: event.viewer,
                viewerId: event.viewerId,
              },
            }),
          })
        : plan(model),
    GotRoster: ({ entries, sessionId }) =>
      plan(
        updateShown(model, sessionId, (session) => ({
          ...session,
          roster: Option.some(entries),
        }))
      ),
    GotSession: ({ session }) =>
      Option.contains(model.openSession, session.id)
        ? presentSession({ animate: true, model, props, session })
        : plan(model),
    HoveredOption: ({ id, index }) =>
      plan({
        ...model,
        combobox: model.combobox.pipe(
          Option.map((open) =>
            open.id === id && open.active !== index
              ? { ...open, active: index }
              : open
          )
        ),
      }),
    KeptSeat: ({ sessionId }) =>
      Option.match(seatState(model, sessionId), {
        onNone: () => plan(model),
        onSome: (state) =>
          plan({
            ...model,
            enrollment: Enrollment.Seat({
              state: { ...state, busy: false, unconfirmed: Option.none() },
            }),
            shown: Option.orElse(state.unconfirmed, () => model.shown),
          }),
      }),
    PickedOption: ({ id, pointerType, value }) => {
      const committed = commitOption({ id, model, props, value });

      return pointerType === "touch"
        ? plan(closeCombobox(committed.model), [
            ...committed.commands,
            BlurActive.make(),
          ])
        : committed;
    },
    PressedComboboxKey: ({ id, key }) => pressedKey({ id, key, model, props }),
    PressedEscape: () => {
      if (Option.isSome(model.openSession)) {
        return closeAndForget(model);
      }

      return model.isPanelOpen ? closePanel(model) : plan(model);
    },
    Projected: ({ visibleCount }) =>
      plan(
        visibleCount === model.visibleCount ? model : { ...model, visibleCount }
      ),
    SettledBookmark: ({ sessionId, visibleCount }) =>
      plan({
        ...model,
        bookmarking: model.bookmarking.filter((id) => id !== sessionId),
        visibleCount,
      }),
    ReadClock: ({ now }) =>
      plan({ ...model, folded: finishedDays(props.foldDays, now), now }),
    ScrolledRoomsDay: ({ date }) =>
      date === model.roomsDay
        ? plan(model)
        : plan({ ...model, roomsDay: date }),
    SucceededSubmitEnrollments: (event) =>
      Option.match(seatState(model, event.sessionId), {
        onNone: () => plan(model),
        onSome: (state) => {
          const enrolled = holds(event.footer, "You're enrolled");
          const seatsT = translator(props.locale);
          const waiting = holds(event.footer, "On the waiting list");

          const next = updateShown(
            {
              ...model,
              enrollment: Enrollment.Seat({
                state: {
                  ...state,
                  busy: false,
                  error: "",
                  footer: event.footer,
                  notice: event.footer.actions === null ? event.notice : "",
                  unconfirmed: Option.none(),
                },
              }),
            },
            event.sessionId,
            (session) => ({
              ...session,
              enrolledCount: event.seats.enrolledCount,
              isFull: event.seats.isFull,
              spotsLeft: event.seats.seatsLeft,
              userEnrolled: enrolled,
              userWaiting: waiting,
              waitingCount: event.seats.waitingCount,
            })
          );

          return plan(next, [
            PatchSeat.make({
              ...projection(next),
              enrolled,
              enrolledLabel: seatsT.n(
                "%(counter)s participant enrolled",
                "%(counter)s participants enrolled",
                event.seats.enrolledCount,
                { counter: event.seats.enrolledCount }
              ),
              sessionId: event.sessionId,
              spotsLabel: seatsT.n(
                "%(counter)s spot left",
                "%(counter)s spots left",
                event.seats.seatsLeft,
                { counter: event.seats.seatsLeft }
              ),
              waiting,
            }),
          ]);
        },
      }),
    SwappedSchedule: ({ ok, view }) =>
      ok
        ? plan({ ...model, isSwapping: false, swaps: model.swaps + 1, view }, [
            Project.make(projection(model)),
          ])
        : plan({ ...model, isSwapping: false }, [
            LoadHref.make({
              href: `${window.location.pathname}${window.location.search}`,
            }),
          ]),
    SwitchedView: ({ view }) => switchedView({ model, props, view }),
    Ticked: ({ now }) => plan({ ...model, now }),
    ToggledFlag: ({ checked, id }) =>
      withFilters({
        filters: { ...model.filters, [id]: checked },
        model,
        props,
      }),
    TypedCombobox: ({ id, value }) =>
      plan({
        ...model,
        combobox: Option.some({ active: -1, id, query: Option.some(value) }),
      }),
  });

const TICK = Duration.seconds(30);

const clockTicks = Subscription.make(
  "clock",
  Stream.fromEffectSchedule(
    Clock.currentTimeMillis.pipe(
      Effect.map((now) => ScheduleIslandMessage.Ticked({ now }))
    ),
    Schedule.spaced(TICK)
  )
);

const sizeFilterPanel = () => {
  const panel = document.querySelector<HTMLElement>("#filter-panel");
  const toggle = document.querySelector("#filter-toggle");

  if (panel === null || toggle === null) {
    return;
  }

  const viewport = window.visualViewport;

  const bottom =
    viewport === null
      ? window.innerHeight
      : viewport.offsetTop + viewport.height;

  const room = Math.max(0, bottom - toggle.getBoundingClientRect().bottom - 20);
  panel.style.setProperty("--filter-panel-room", `${room}px`);
};

const panelSizing = Subscription.direct<undefined, Message>(
  "panel-sizing",
  undefined,
  undefined,
  () => {
    let queued = false;

    const schedule = () => {
      if (queued) {
        return;
      }

      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        sizeFilterPanel();
      });
    };

    sizeFilterPanel();
    window.addEventListener("resize", schedule, {
      capture: true,
      passive: true,
    });
    window.addEventListener("scroll", schedule, {
      capture: true,
      passive: true,
    });

    return () => {
      window.removeEventListener("resize", schedule, { capture: true });
      window.removeEventListener("scroll", schedule, { capture: true });
    };
  }
);

const scrollerWidth = Subscription.direct<undefined, Message>(
  "scroller-width",
  undefined,
  undefined,
  () => {
    const scroller = document.querySelector<HTMLElement>("#app-scroll");

    const observer = new ResizeObserver(() => {
      scroller?.style.setProperty(
        "--app-scroll-w",
        `${scroller.clientWidth}px`
      );
    });

    if (scroller !== null) {
      observer.observe(scroller);
    }

    return () => {
      observer.disconnect();
    };
  }
);

const isPlainClick = (event: MouseEvent) =>
  !event.defaultPrevented &&
  event.button === 0 &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey;

const samePageLink = (target: Element): Option.Option<Message> => {
  const anchor = target.closest("a[href]");

  if (
    !(anchor instanceof HTMLAnchorElement) ||
    anchor.target !== "" ||
    anchor.hasAttribute("download")
  ) {
    return Option.none();
  }

  const url = new URL(anchor.href, window.location.href);

  return url.origin === window.location.origin &&
    url.pathname === window.location.pathname
    ? Option.some(
        ScheduleIslandMessage.ClickedSamePageLink({
          hash: url.hash,
          search: url.search,
        })
      )
    : Option.none();
};

const clickMessage = (target: Element): Option.Option<Message> => {
  const bookmark = target.closest<HTMLElement>("[data-bookmark-toggle]");

  if (bookmark !== null && bookmark.closest("#schedule-region") !== null) {
    return Option.some(
      ScheduleIslandMessage.ClickedBookmark({
        bookmarked: bookmark.getAttribute("aria-pressed") === "true",
        count: Number(
          bookmark.querySelector("[data-bookmark-count]")?.textContent ?? "0"
        ),
        sessionId: Number(bookmark.dataset.sessionId),
      })
    );
  }

  const fold = target.closest<HTMLElement>("[data-day-fold]");

  if (fold !== null) {
    return Option.some(
      ScheduleIslandMessage.ClickedDayFold({ date: foldDateOf(fold) })
    );
  }

  return samePageLink(target);
};

const FILTERS_WRAPPER = ".filters-popover-wrapper";

const outsideFilters = (target: EventTarget | null) =>
  target instanceof Element && target.closest(FILTERS_WRAPPER) === null;

const focusLeftFilters = (target: EventTarget | null) =>
  outsideFilters(target) &&
  target instanceof Element &&
  target.querySelector(FILTERS_WRAPPER) === null;

const preventRailContextMenu = (event: MouseEvent) => {
  if (
    event.target instanceof Element &&
    event.target.closest(".schedule-rail") !== null
  ) {
    event.preventDefault();
  }
};

const documentClicks = Subscription.direct<undefined, Message>(
  "document-clicks",
  undefined,
  undefined,
  (_context, controls) => {
    const onClick = (event: MouseEvent) => {
      if (outsideFilters(event.target)) {
        controls.emit(ScheduleIslandMessage.ClickedOutsideFilters());
      }

      if (!isPlainClick(event) || !(event.target instanceof Element)) {
        return;
      }

      const message = clickMessage(event.target);

      if (Option.isSome(message)) {
        controls.emit(message.value, () => {
          event.preventDefault();
        });
      }
    };

    const onFocusIn = (event: FocusEvent) => {
      if (focusLeftFilters(event.target)) {
        controls.emit(ScheduleIslandMessage.ClickedOutsideFilters());
      }
    };

    const onPopState = () => {
      controls.emit(
        ScheduleIslandMessage.ChangedUrl({ search: window.location.search })
      );
    };

    document.addEventListener("click", onClick);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("contextmenu", preventRailContextMenu);
    window.addEventListener("popstate", onPopState);

    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("contextmenu", preventRailContextMenu);
      window.removeEventListener("popstate", onPopState);
    };
  }
);

const enhancements = (model: Model) =>
  Subscription.direct<undefined, Message>(
    "schedule-enhancements",
    [model.view, model.swaps],
    undefined,
    (_context, controls) =>
      startEnhancements((date) => {
        controls.emit(ScheduleIslandMessage.ScrolledRoomsDay({ date }));
      })
  );

const initialModel = (props: Props): Model => ({
  combobox: Option.none(),
  bookmarking: [],
  enrollment: Option.match(props.openSession, {
    onNone: () => Enrollment.NotAvailable(),
    onSome: (session) => enrollmentFor(props, session),
  }),
  filters: parseFilters({
    choices: props.choices,
    search: props.query,
    showBookmarked: props.showBookmarked,
  }),
  folded: finishedDays(props.foldDays, props.now),
  isNarrow: false,
  isPanelOpen: false,
  isSwapping: false,
  now: props.now,
  openSession: props.openSession.pipe(Option.map((session) => session.id)),
  roomsDay: "",
  shown: props.openSession,
  swaps: 0,
  view: props.view,
  visibleCount: props.visibleCount,
});

const LazySessionDialog = Component.lazy<typeof SessionDialog>(
  "SessionDialog",
  () =>
    Effect.runPromise(
      Effect.promise(() => import("./modal.js")).pipe(
        Effect.map((loaded) => loaded.SessionDialog)
      )
    )
);

const IDLE_TIMEOUT_MS = 4000;

const whenIdle = Effect.suspend(() =>
  "requestIdleCallback" in window
    ? Effect.callback<undefined>((resume) => {
        window.requestIdleCallback(
          () => {
            resume(Effect.undefined);
          },
          { timeout: IDLE_TIMEOUT_MS }
        );
      })
    : Effect.sleep(Duration.millis(IDLE_TIMEOUT_MS))
);

export const PreloadDialog = Command.make(
  "PreloadDialog",
  { args: { signedIn: Schema.Boolean } },
  ({ signedIn }) =>
    whenIdle.pipe(
      Effect.andThen(
        Effect.all(
          [
            Effect.promise(() => LazySessionDialog.preload()),
            Effect.promise(() => import("./dom-dialog.js")),
            signedIn
              ? Effect.promise(() => import("../../../rpc.js"))
              : Effect.void,
          ],
          { concurrency: "unbounded", discard: true }
        )
      ),
      Effect.as(Component.noop)
    )
);

export const ScheduleIsland = Html.component({
  message: ScheduleIslandMessage,
  model: ScheduleIslandModel,
  name: "ScheduleIsland",
  props: ScheduleIslandProps,
}).make({
  init: ($) => {
    const model = initialModel($.props);

    return $.set(model).run(
      ReadClock.make(),
      PreloadDialog.make({ signedIn: $.props.signedIn }),
      ReplaceQuery.make({ updates: filterUpdates($.props, model.filters) }),
      ...Option.match($.props.openSession, {
        onNone: (): readonly Cmd[] => [],
        onSome: (session) => [
          ShowDialog.make({ animate: false, sessionId: session.id }),
          ...rosterCommands($.props, session),
          ...footerCommands($.props, session.id),
        ],
      })
    );
  },
  subscriptions: ($) => [
    clockTicks,
    documentClicks,
    scrollerWidth,
    enhancements($.model),
    HtmlSubscription.onDocument("keydown", ({ defaultPrevented, key }) =>
      key === "Escape" && !defaultPrevented
        ? ScheduleIslandMessage.PressedEscape()
        : undefined
    ),
    HtmlSubscription.onMediaQuery("(max-width: 30rem)", (isNarrow) =>
      ScheduleIslandMessage.ChangedViewport({ isNarrow })
    ),
    $.model.isPanelOpen && !$.model.isNarrow && panelSizing,
  ],
  update: ($, message) => {
    const next = updateEventPage($.model, $.props, message);

    return $.set(next.model).run(...settle($.model, next));
  },
  view: (h, model) => {
    const t = translator(h.props.locale);
    const state = { model, props: h.props, t };

    return h.div.class("contents").children(
      FilterToolbar(h, state),
      NoResults(h, {
        isShown: isFiltering(model.filters) && model.visibleCount === 0,
        t,
      }),
      h.dialog
        .id(
          Option.isSome(model.shown)
            ? `session-${model.shown.value.id}`
            : "session-dialog"
        )
        .attr("data-session-dialog", "")
        .class("modal modal-capped max-w-200 w-[calc(100%-0.5rem)]")
        .attr(
          "aria-labelledby",
          Option.isSome(model.shown)
            ? `session-${model.shown.value.id}-title`
            : undefined
        )
        .children(
          Option.isSome(model.shown) &&
            LazySessionDialog(h, {
              key: String(model.shown.value.id),
              onEmit: {
                ChoseFooter: ({ sessionId }) =>
                  ScheduleIslandMessage.ClickedFooterChoice({ sessionId }),
                Closed: () => ScheduleIslandMessage.ClosedSessionDialog(),
              },
              props: {
                enrollment: model.enrollment,
                locale: h.props.locale,
                session: model.shown.value,
                slug: h.props.slug,
                useParticipantsLabel: h.props.useParticipantsLabel,
              },
            })
        )
    );
  },
});
