import { Option, Schema } from "effect";
import { defineTaggedUnion } from "foldkit/schema";

import { EnrollmentActions, enrollmentActionsFor } from "./enrollment-slot.js";
import { ComboboxId, FilterState, parseFilters } from "./filters.js";
import { EventPageFlags, RosterEntry } from "./flags.js";
import {
  finishedDays,
  openableSession,
  showsBookmarked,
} from "./schedule-state.js";

export const OpenCombobox = Schema.Struct({
  active: Schema.Int,
  id: ComboboxId,
  query: Schema.Option(Schema.String),
});

export type OpenCombobox = typeof OpenCombobox.Type;

export const RosterState = defineTaggedUnion({
  Failed: {},
  Loaded: { entries: Schema.Array(RosterEntry) },
  Loading: {},
});

export type RosterState = typeof RosterState.Type;

export const LoadedRoster = Schema.Struct({
  sessionId: Schema.Int,
  state: RosterState,
});

export type LoadedRoster = typeof LoadedRoster.Type;

export const EventPageModel = Schema.Struct({
  ...EventPageFlags.fields,
  combobox: Schema.Option(OpenCombobox),
  enrollment: EnrollmentActions,
  filters: FilterState,
  foldedDays: Schema.Array(Schema.String),
  isCalendarMenuOpen: Schema.Boolean,
  isNarrow: Schema.Boolean,
  isPanelOpen: Schema.Boolean,
  openSession: Schema.Option(Schema.Int),
  roomsDay: Schema.String,
  rosters: Schema.Array(LoadedRoster),
  shownSession: Schema.Option(Schema.Int),
});

export type EventPageModel = typeof EventPageModel.Type;

export const SESSION_DIALOG_ID = "session-dialog";

export const initEventPage = (flags: EventPageFlags): EventPageModel => {
  const openSession = openableSession(flags, flags.query);

  return {
    ...flags,
    combobox: Option.none(),
    enrollment: Option.match(openSession, {
      onNone: () => EnrollmentActions.NotAvailable(),
      onSome: (sessionId) =>
        enrollmentActionsFor({
          canEnrollNow: flags.sessions.some(
            (session) =>
              session.id === sessionId &&
              (session.availability === "available" ||
                session.availability === "full")
          ),
          loginUrl: flags.loginUrl,
          sessionId,
          signedIn: flags.signedIn,
          slug: flags.hero.slug,
          takesEnrollment: flags.sessions.some(
            (session) => session.id === sessionId && session.takesEnrollment
          ),
        }),
    }),
    filters: parseFilters({
      choices: flags.choices,
      search: flags.query,
      showBookmarked: showsBookmarked(flags),
    }),
    foldedDays: finishedDays(flags),
    isCalendarMenuOpen: false,
    isNarrow: false,
    isPanelOpen: false,
    openSession,
    roomsDay: "",
    rosters: [],
    shownSession: openSession,
  };
};
