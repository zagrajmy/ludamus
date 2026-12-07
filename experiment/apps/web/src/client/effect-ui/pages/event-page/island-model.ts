import { EnrollFooter } from "@zagrajmy/core/enrollment/footer";
import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { AvatarPerson } from "../../../../ui/avatar-person.js";
import { Locale } from "../../../../ui/i18n.js";
import {
  FooterSeats,
  FooterState,
} from "../../../event-page/enrollment/model.js";
import {
  ComboboxId,
  FilterChip,
  FilterState,
  FlagId,
  SelectId,
} from "../../../event-page/filters.js";
import {
  FilterChoices,
  RosterEntry,
  ScheduleView,
  SessionView,
} from "../../../event-page/flags.js";

export const OpenCombobox = Schema.Struct({
  active: Schema.Int,
  id: ComboboxId,
  query: Schema.Option(Schema.String),
});

export type OpenCombobox = typeof OpenCombobox.Type;

export const Enrollment = UiSchema.TaggedEnum({
  Loading: { sessionId: Schema.Int },
  NotAvailable: {},
  Seat: { state: FooterState },
  SignInToEnroll: { href: Schema.String },
});

export const FoldDay = Schema.Struct({
  date: Schema.String,
  endsAt: Schema.Finite,
});

export const ScheduleIslandProps = Schema.Struct({
  choices: FilterChoices,
  foldDays: Schema.Array(FoldDay),
  hasEnrollableSessions: Schema.Boolean,
  isCompact: Schema.Boolean,
  locale: Locale,
  loginUrl: Schema.String,
  now: Schema.Finite,
  openSession: Schema.Option(SessionView),
  query: Schema.String,
  showBookmarked: Schema.Boolean,
  signedIn: Schema.Boolean,
  slug: Schema.String,
  useParticipantsLabel: Schema.Boolean,
  view: ScheduleView,
  visibleCount: Schema.Int,
});

export const ScheduleIslandModel = Schema.Struct({
  bookmarking: Schema.Array(Schema.Int),
  combobox: Schema.Option(OpenCombobox),
  enrollment: Enrollment,
  filters: FilterState,
  folded: Schema.Array(Schema.String),
  isNarrow: Schema.Boolean,
  isPanelOpen: Schema.Boolean,
  isSwapping: Schema.Boolean,
  now: Schema.Finite,
  openSession: Schema.Option(Schema.Int),
  roomsDay: Schema.String,
  shown: Schema.Option(SessionView),
  swaps: Schema.Int,
  view: ScheduleView,
  visibleCount: Schema.Int,
});

export const ScheduleIslandMessage = UiSchema.TaggedEnum({
  BlurredCombobox: { id: ComboboxId },
  ChangedAge: { value: Schema.String },
  ChangedSearch: { value: Schema.String },
  ChangedSelect: { id: SelectId, value: Schema.String },
  ChangedTag: { slug: Schema.String, value: Schema.String },
  ChangedUrl: { search: Schema.String },
  ChangedViewport: { isNarrow: Schema.Boolean },
  ClickedApplyFilters: {},
  ClickedBookmark: {
    bookmarked: Schema.Boolean,
    count: Schema.Int,
    sessionId: Schema.Int,
  },
  ClickedClearAll: {},
  ClickedCloseFilters: {},
  ClickedCombobox: { id: ComboboxId },
  ClickedComboboxToggle: { id: ComboboxId },
  ClickedDayFold: { date: Schema.String },
  ClickedFiltersToggle: {},
  ClickedFooterChoice: { sessionId: Schema.Int },
  ClickedOutsideFilters: {},
  ClickedRemoveChip: { chip: FilterChip },
  ClickedSamePageLink: { hash: Schema.String, search: Schema.String },
  ClosedSessionDialog: {},
  FailedReadEnrollFooter: { sessionId: Schema.Int },
  FailedReadSession: { sessionId: Schema.Int },
  FailedSubmitEnrollments: {
    error: Schema.String,
    footer: Schema.NullOr(EnrollFooter),
    sessionId: Schema.Int,
  },
  FocusedGuard: { selector: Schema.String },
  GotEnrollFooter: {
    eventSlug: Schema.String,
    footer: EnrollFooter,
    seats: FooterSeats,
    sessionId: Schema.Int,
    viewer: AvatarPerson,
    viewerId: Schema.Int,
  },
  GotRoster: { entries: Schema.Array(RosterEntry), sessionId: Schema.Int },
  GotSession: { session: SessionView },
  HoveredOption: { id: ComboboxId, index: Schema.Int },
  KeptSeat: { sessionId: Schema.Int },
  PickedOption: {
    id: ComboboxId,
    pointerType: Schema.String,
    value: Schema.String,
  },
  PressedComboboxKey: { id: ComboboxId, key: Schema.String },
  PressedEscape: {},
  Projected: { visibleCount: Schema.Int },
  SettledBookmark: { sessionId: Schema.Int, visibleCount: Schema.Int },
  ReadClock: { now: Schema.Finite },
  ScrolledRoomsDay: { date: Schema.String },
  SucceededSubmitEnrollments: {
    footer: EnrollFooter,
    notice: Schema.String,
    seats: FooterSeats,
    sessionId: Schema.Int,
  },
  SwappedSchedule: { ok: Schema.Boolean, view: ScheduleView },
  SwitchedView: { view: ScheduleView },
  Ticked: { now: Schema.Finite },
  ToggledFlag: { checked: Schema.Boolean, id: FlagId },
  TypedCombobox: { id: ComboboxId, value: Schema.String },
});
