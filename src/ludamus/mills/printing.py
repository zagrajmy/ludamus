"""Printing subdomain business logic.

Assembles the printable materials of the public ``/print`` page (per-room-and-day
door cards, a printed timetable, description-rich per-area time-range pages, and
the participants' session list)
from scheduled agenda items. The timetable draws an idle room as an empty
column; door cards are participant-facing and list only rooms and hours that
actually hold a session.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import timedelta
from functools import partial
from itertools import pairwise
from math import ceil
from typing import TYPE_CHECKING

from ludamus.pacts.printing import (
    AreaScheduleDocumentDTO,
    AreaScheduleSessionDTO,
    AreaScheduleSpaceDTO,
    DoorCardDTO,
    DoorCardEntryDTO,
    DoorCardsDocumentDTO,
    PrintablesReadyNotification,
    PrintablesReminderServiceProtocol,
    PrintOptionDTO,
    PrintQueryDTO,
    PrintSessionDTO,
    PrintSessionListDocumentDTO,
    PrintSessionListItemDTO,
    PrintSessionListPageDTO,
    PrintTimetableDocumentDTO,
    PrintTimetablePageDTO,
    PrintTimetableRowDTO,
    PrintTimetableTileDTO,
)
from ludamus.pacts.time_ranges import overlaps

if TYPE_CHECKING:
    from datetime import date, datetime

    from ludamus.pacts.event import EventRepositoryProtocol
    from ludamus.pacts.printing import (
        PrintablesNotifierProtocol,
        PrintablesReminderRepositoryProtocol,
    )
    from ludamus.pacts.services import TransactionProtocol
    from ludamus.pacts.timetable import AgendaItemDTO, AgendaItemRepositoryProtocol
    from ludamus.pacts.tracks import TrackRepositoryProtocol
    from ludamus.pacts.venues import SpaceDTO, SpaceRepositoryProtocol


MAX_TIMETABLE_SPACES_PER_PAGE = 4
# ponytail: counts stand in for printed height, sized against the dense e2e
# fixture's A4 sheets. Long wrapping titles, long descriptions, or long rows in
# the timetable can still overflow; estimate height per row if that bites.
MAX_TIMETABLE_ROWS_PER_PAGE = 11
MAX_DOOR_CARD_ENTRIES_PER_SHEET = 12
MAX_SESSION_LIST_ROWS_PER_SHEET = 15
MAX_SESSION_LIST_DESCRIBED_ROWS_PER_SHEET = 6


def _to_session(item: AgendaItemDTO) -> PrintSessionDTO:
    return PrintSessionDTO(title=item.session_title, presenter_name=item.presenter_name)


def _in_range(item: AgendaItemDTO, time_range: tuple[datetime, datetime]) -> bool:
    start, end = time_range
    return overlaps(span=item, start=start, end=end)


def _entry_start(entry: DoorCardEntryDTO) -> datetime:
    return entry.start_time


def _tile_position(tile: PrintTimetableTileDTO) -> tuple[int, int]:
    return (tile.row, tile.col)


def _space_order(space: SpaceDTO) -> tuple[int, str, int]:
    return (space.programme_order, space.name, space.pk)


def _session_list_order(
    item: AgendaItemDTO, space_order: dict[int, tuple[int, str, int]]
) -> tuple[datetime, bool, tuple[int, str, int]]:
    # At one time, sessions placed without a space follow those in rooms; a
    # room this run does not know sorts after the ones it does.
    if item.space_id is None:
        return (item.start_time, True, (0, "", 0))
    fallback = (len(space_order), item.space_name, item.space_id)
    return (item.start_time, False, space_order.get(item.space_id, fallback))


def _chunks[T](values: list[T], size: int) -> list[list[T]]:
    return [values[index : index + size] for index in range(0, len(values), size)]


def _even_chunks[T](values: list[T], cap: int) -> list[list[T]]:
    # As few sheets as the cap allows, filled evenly: thirteen rows under a cap
    # of twelve print as 7 + 6, not as a full sheet and a near-empty one.
    return _chunks(values, ceil(len(values) / ceil(len(values) / cap)))


def _space_range_name(names: list[str | None]) -> str | None:
    named = [name for name in names if name is not None]
    if len(names) <= 1 or not named:
        return None
    first, last = named[0], named[-1]
    return first if first == last else f"{first} - {last}"


def _span(item: AgendaItemDTO) -> tuple[float, float]:
    return (item.start_time.timestamp(), item.end_time.timestamp())


def _lane_key(item: AgendaItemDTO) -> tuple[float, float, str, int]:
    start, end = _span(item)
    return (start, end, item.session_title.casefold(), item.pk)


def _overlap_groups(items: list[AgendaItemDTO]) -> list[list[AgendaItemDTO]]:
    # Runs of sessions joined by overlap; touching ends start a new run.
    groups: list[list[AgendaItemDTO]] = []
    group_end = 0.0
    for item in sorted(items, key=_lane_key):
        start, end = _span(item)
        if groups and start < group_end:
            groups[-1].append(item)
            group_end = max(group_end, end)
        else:
            groups.append([item])
            group_end = end
    return groups


def _lanes_in_column(items: list[AgendaItemDTO]) -> dict[int, tuple[int, int]]:
    # Each run splits its tile width only between its own lanes, so a session
    # clear of every other keeps the full column.
    assigned: dict[int, tuple[int, int]] = {}
    for group in _overlap_groups(items):
        lanes = _spaceless_lanes(group)
        for lane_index, lane in enumerate(lanes):
            for item in lane:
                assigned[item.pk] = (lane_index, len(lanes))
    return assigned


def _spaceless_lanes(items: list[AgendaItemDTO]) -> list[list[AgendaItemDTO]]:
    # Nothing keeps sessions without a space apart in time, and tiles sharing
    # a column paint over each other, so each lane takes the next session
    # that starts once its last one has ended. Compared as instants, as the
    # rows are: on the night the clocks go back the wall clock overlaps.
    lanes: list[list[AgendaItemDTO]] = []
    for item in sorted(items, key=_span):
        start, _ = _span(item)
        free = next((lane for lane in lanes if _span(lane[-1])[1] <= start), None)
        if free is None:
            lanes.append([item])
        else:
            free.append(item)
    return lanes


def _timetable_pages(
    *, day: date, columns: list[tuple[str | None, list[AgendaItemDTO]]]
) -> list[PrintTimetablePageDTO]:
    # The day's sessions in these rooms, MAX_TIMETABLE_ROWS_PER_PAGE rows a
    # sheet; none when there are no sessions. Rows are the stretches between
    # the instants the programme changes, so a session is one tile spanning
    # exactly the rows it covers — the shape of the event page's rooms view.
    # A session across a sheet break is cut into a tile on each sheet.
    # Instants are keyed as timestamps: on the night the clocks go back two
    # datetimes an hour apart compare equal.
    # A column is a room or a lane of sessions without one (named None).
    col = {
        item.pk: index
        for index, (_, column_items) in enumerate(columns, start=1)
        for item in column_items
    }
    lanes = {
        item_pk: lane
        for _, column_items in columns
        for item_pk, lane in _lanes_in_column(column_items).items()
    }
    if not (items := [item for _, column_items in columns for item in column_items]):
        return []
    instants = {
        instant.timestamp(): instant
        for item in items
        for instant in (item.start_time, item.end_time)
    }
    sheets = _even_chunks(list(pairwise(sorted(instants))), MAX_TIMETABLE_ROWS_PER_PAGE)

    def sheet(rows: list[tuple[float, float]], index: int) -> PrintTimetablePageDTO:
        first, last = rows[0][0], rows[-1][1]
        edges = [start for start, _ in rows] + [last]
        line = {key: number for number, key in enumerate(edges, start=1)}

        def tile(item: AgendaItemDTO) -> PrintTimetableTileDTO:
            row = line[max(item.start_time.timestamp(), first)]
            lane_index, lane_count = lanes[item.pk]
            return PrintTimetableTileDTO(
                session=_to_session(item),
                start_time=item.start_time,
                end_time=item.end_time,
                col=col[item.pk],
                row=row,
                span=line[min(item.end_time.timestamp(), last)] - row,
                lane_index=lane_index,
                lane_count=lane_count,
            )

        return PrintTimetablePageDTO(
            day=day,
            space_names=[name for name, _ in columns],
            rows=[
                PrintTimetableRowDTO(start_time=instants[start], end_time=instants[end])
                for start, end in rows
            ],
            tiles=sorted(
                (
                    tile(item)
                    for item in items
                    if item.start_time.timestamp() < last
                    and item.end_time.timestamp() > first
                ),
                # Down the rows, then across the columns: the visual order.
                key=_tile_position,
            ),
            space_range_name=_space_range_name([name for name, _ in columns]),
            sheet_index=index,
            sheet_count=len(sheets),
        )

    return [sheet(rows, index) for index, rows in enumerate(sheets, start=1)]


def _timetable_columns(
    spaces: list[SpaceDTO], items: list[AgendaItemDTO]
) -> list[tuple[str | None, list[AgendaItemDTO]]]:
    by_space: dict[int | None, list[AgendaItemDTO]] = defaultdict(list)
    for item in items:
        by_space[item.space_id].append(item)
    rooms = [(space.name, by_space.get(space.pk, [])) for space in spaces]
    lanes = _spaceless_lanes(by_space.get(None, []))
    return [*rooms, *((None, lane) for lane in lanes)]


class PrintMaterialsService:
    def __init__(
        self,
        events: EventRepositoryProtocol,
        spaces: SpaceRepositoryProtocol,
        agenda_items: AgendaItemRepositoryProtocol,
        tracks: TrackRepositoryProtocol,
    ) -> None:
        self._events = events
        self._spaces = spaces
        self._agenda_items = agenda_items
        self._tracks = tracks

    def list_tracks(self, event_pk: int) -> list[PrintOptionDTO]:
        return [
            PrintOptionDTO(pk=track.pk, name=track.name, slug=track.slug)
            for track in self._tracks.list_public_by_event(event_pk)
        ]

    def build_door_cards(self, query: PrintQueryDTO) -> DoorCardsDocumentDTO:
        event = self._events.read(query.event_pk)
        spaces = self._scoped_spaces(
            query.event_pk, query.scope_space_pks, query.track_pk
        )
        items = self._agenda_items.list_by_event(query.event_pk, public_only=True)
        if query.time_range is not None:
            items = [item for item in items if _in_range(item, query.time_range)]
        items_by_space = self._group_by_space(items)

        cards: list[DoorCardDTO] = []
        for space in spaces:
            # Cards hang on doors for participants: a room with nothing
            # scheduled gets no card, and empty hours are simply not listed.
            entries_by_day: dict[date, list[DoorCardEntryDTO]] = defaultdict(list)

            for item in items_by_space.get(space.pk, []):
                day = item.start_time.astimezone(query.tz).date()
                entries_by_day[day].append(
                    DoorCardEntryDTO(
                        start_time=item.start_time,
                        end_time=item.end_time,
                        session=_to_session(item),
                    )
                )

            for day in sorted(entries_by_day):
                entries = sorted(entries_by_day[day], key=_entry_start)
                sheets = _even_chunks(entries, MAX_DOOR_CARD_ENTRIES_PER_SHEET)
                cards += [
                    DoorCardDTO(
                        space_name=space.name,
                        capacity=space.capacity,
                        day=day,
                        entries=sheet,
                        sheet_index=index,
                        sheet_count=len(sheets),
                    )
                    for index, sheet in enumerate(sheets, start=1)
                ]

        return DoorCardsDocumentDTO(
            event_name=event.name,
            event_description=event.description,
            event_start=event.start_time,
            event_end=event.end_time,
            scope_name=query.scope_name,
            cards=cards,
        )

    def build_timetable(self, query: PrintQueryDTO) -> PrintTimetableDocumentDTO:
        event = self._events.read(query.event_pk)
        spaces = self._scoped_spaces(
            query.event_pk, query.scope_space_pks, query.track_pk
        )
        all_items = (
            self._agenda_items.list_by_track(query.track_pk, public_only=True)
            if query.track_pk is not None
            else self._agenda_items.list_by_event(query.event_pk, public_only=True)
        )
        if query.time_range is not None:
            all_items = [
                item for item in all_items if _in_range(item, query.time_range)
            ]
        # One sheet per day and column chunk that holds anything. A sheet
        # scoped to rooms leaves sessions without a space off.
        space_pks = {space.pk for space in spaces}
        by_day: dict[date, list[AgendaItemDTO]] = defaultdict(list)
        for item in all_items:
            if item.space_id in space_pks or (
                item.space_id is None and query.scope_space_pks is None
            ):
                by_day[item.start_time.astimezone(query.tz).date()].append(item)
        pages = [
            page
            for day in sorted(by_day)
            for chunk in _chunks(
                _timetable_columns(spaces, by_day[day]), MAX_TIMETABLE_SPACES_PER_PAGE
            )
            for page in _timetable_pages(day=day, columns=chunk)
        ]

        return PrintTimetableDocumentDTO(
            event_name=event.name,
            event_description=event.description,
            event_start=event.start_time,
            event_end=event.end_time,
            scope_name=query.scope_name,
            is_unscoped=(
                query.scope_space_pks is None
                and query.track_pk is None
                and query.time_range is None
            ),
            pages=pages,
        )

    def build_area_schedule(self, query: PrintQueryDTO) -> AreaScheduleDocumentDTO:
        event = self._events.read(query.event_pk)
        range_start, range_end = query.time_range or (event.start_time, event.end_time)
        spaces = self._scoped_spaces(
            query.event_pk, query.scope_space_pks, query.track_pk
        )
        items = (
            self._agenda_items.list_by_track(query.track_pk, public_only=True)
            if query.track_pk is not None
            else self._agenda_items.list_by_event(query.event_pk, public_only=True)
        )
        if query.time_range is not None:
            items = [item for item in items if _in_range(item, query.time_range)]
        grouped = self._group_by_space(items)

        space_dtos: list[AreaScheduleSpaceDTO] = []
        for space in spaces:
            sessions: list[AreaScheduleSessionDTO] = []
            for item in grouped.get(space.pk, []):
                sessions.append(
                    AreaScheduleSessionDTO(
                        title=item.session_title,
                        presenter_name=item.presenter_name,
                        description=item.session_description,
                        start_time=item.start_time,
                        end_time=item.end_time,
                    )
                )
                if query.time_range is None:
                    range_start = min(range_start, item.start_time)
                    range_end = max(range_end, item.end_time)
            space_dtos.append(
                AreaScheduleSpaceDTO(
                    space_name=space.name, capacity=space.capacity, sessions=sessions
                )
            )

        return AreaScheduleDocumentDTO(
            event_name=event.name,
            event_description=event.description,
            event_start=event.start_time,
            event_end=event.end_time,
            range_start=range_start,
            range_end=range_end,
            scope_name=query.scope_name,
            spaces=space_dtos,
        )

    def build_session_list(self, query: PrintQueryDTO) -> PrintSessionListDocumentDTO:
        # Unscoped by design: a participant walks the whole venue.
        event = self._events.read(query.event_pk)
        items = self._agenda_items.list_by_event(query.event_pk, public_only=True)
        space_order = {
            space.pk: _space_order(space)
            for space in self._spaces.list_by_event(query.event_pk)
        }
        by_day: dict[date, list[PrintSessionListItemDTO]] = defaultdict(list)
        for item in sorted(
            items, key=partial(_session_list_order, space_order=space_order)
        ):
            by_day[item.start_time.astimezone(query.tz).date()].append(
                PrintSessionListItemDTO(
                    title=item.session_title,
                    presenter_name=item.presenter_name,
                    description=item.session_description,
                    start_time=item.start_time,
                    end_time=item.end_time,
                    space_name=item.space_name,
                )
            )
        cap = (
            MAX_SESSION_LIST_DESCRIBED_ROWS_PER_SHEET
            if query.descriptions
            else MAX_SESSION_LIST_ROWS_PER_SHEET
        )
        pages: list[PrintSessionListPageDTO] = []
        for day, sessions in by_day.items():
            sheets = _even_chunks(sessions, cap)
            pages += [
                PrintSessionListPageDTO(
                    day=day, sessions=sheet, sheet_index=index, sheet_count=len(sheets)
                )
                for index, sheet in enumerate(sheets, start=1)
            ]
        return PrintSessionListDocumentDTO(
            event_name=event.name,
            event_description=event.description,
            event_start=event.start_time,
            event_end=event.end_time,
            pages=pages,
        )

    def _scoped_spaces(
        self,
        event_pk: int,
        scope_space_pks: frozenset[int] | None,
        track_pk: int | None,
    ) -> list[SpaceDTO]:
        all_nodes = self._spaces.list_by_event(event_pk)
        # Only leaves (childless nodes) are bookable rooms worth printing.
        parent_pks = {n.parent_id for n in all_nodes if n.parent_id is not None}
        spaces = sorted(
            (s for s in all_nodes if s.pk not in parent_pks), key=_space_order
        )
        if track_pk is not None:
            track_space_pks = frozenset(self._tracks.list_space_pks(track_pk))
            spaces = [s for s in spaces if s.pk in track_space_pks]
        if scope_space_pks is None:
            return spaces
        return [s for s in spaces if s.pk in scope_space_pks]

    @staticmethod
    def _group_by_space(
        items: list[AgendaItemDTO],
    ) -> dict[int | None, list[AgendaItemDTO]]:
        items_by_space: dict[int | None, list[AgendaItemDTO]] = defaultdict(list)
        for item in items:
            items_by_space[item.space_id].append(item)
        for grouped in items_by_space.values():
            grouped.sort(key=lambda x: x.start_time)
        return items_by_space


PRINTABLES_REMINDER_LEAD_TIME = timedelta(days=2)


class PrintablesReminderService(PrintablesReminderServiceProtocol):
    """Reminds organizers to print their materials before the event.

    `mark_printed` records that an organizer opened a print-ready page;
    `send_due_reminders` (run periodically) emails organizers of events starting
    within the lead time who have not printed yet, once per event.
    """

    def __init__(
        self,
        *,
        transaction: TransactionProtocol,
        reminders: PrintablesReminderRepositoryProtocol,
        notifier: PrintablesNotifierProtocol,
    ) -> None:
        self._transaction = transaction
        self._reminders = reminders
        self._notifier = notifier

    def mark_printed(self, event_pk: int) -> None:
        self._reminders.mark_printed(event_pk)

    def send_due_reminders(self, *, now: datetime) -> int:
        due = self._reminders.list_pending_reminders(
            now=now, lead_time=PRINTABLES_REMINDER_LEAD_TIME
        )
        reminded = 0
        for reminder in due:
            # Mark sent inside the same transaction as the notifications so a
            # crash mid-batch never leaves an event marked-but-unnotified; the
            # emails themselves are deferred to after-commit by the notifier.
            with self._transaction.atomic():
                if not self._reminders.claim_reminder(reminder.event_pk, at=now):
                    # An overlapping sweep got to this event first.
                    continue
                reminded += 1
                for recipient_id in reminder.recipients:
                    self._notifier.notify_printables_ready(
                        PrintablesReadyNotification(
                            recipient_user_id=recipient_id,
                            event_name=reminder.event_name,
                            event_slug=reminder.event_slug,
                            sphere_domain=reminder.sphere_domain,
                        )
                    )
        return reminded
