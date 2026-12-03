from __future__ import annotations

import logging
from datetime import UTC, datetime
from typing import TYPE_CHECKING

from ludamus.mills.event import check_event_dates
from ludamus.pacts.event import EventSlugConflictError
from ludamus.pacts.event_settings import (
    EventDisplaySettingsContextDTO,
    EventSettingsServiceProtocol,
)
from ludamus.pacts.ids import EventId
from ludamus.pacts.services import DatabaseConstraintError
from ludamus.specs.event_publication import resolve_publication
from ludamus.specs.parley import event_chat_may_close

logger = logging.getLogger(__name__)

if TYPE_CHECKING:
    from ludamus.pacts.cover_designs import CoverDesignDraft
    from ludamus.pacts.event import (
        EventDTO,
        EventProposalSettingsDTO,
        EventUpdateData,
        PublicationIntent,
    )
    from ludamus.pacts.event_settings import (
        EventSettingsRepos,
        ProposalSettingsUpdateData,
    )
    from ludamus.pacts.parley import ParleyRevocationServiceProtocol
    from ludamus.pacts.services import TransactionProtocol


def _check_dates(current: EventDTO, data: EventUpdateData) -> None:
    """Refuse a patch that would leave the event's dates inconsistent.

    A partial update only names some of the three, so each is read from the
    patch or, failing that, from the event as it stands — the same pair the
    table's check constraint will see. `EventsService.create` owns these
    invariants for a new event; this is the same pair for an edit, raising
    the same errors, so a caller handles one vocabulary rather than a
    constraint violation.

    Raises:
        EventDatesInvalidError: the end would not be after the start.
        EventPublicationInvalidError: the event would publish after it starts.
    """
    check_event_dates(
        start_time=data.get("start_time", current.start_time),
        end_time=data.get("end_time", current.end_time),
        publication_time=data.get("publication_time", current.publication_time),
    )


class EventSettingsService(EventSettingsServiceProtocol):
    def __init__(
        self,
        *,
        transaction: TransactionProtocol,
        repos: EventSettingsRepos,
        chat: ParleyRevocationServiceProtocol,
    ) -> None:
        self._transaction = transaction
        self._repos = repos
        self._chat = chat

    def update_general(
        self,
        *,
        sphere_id: int,
        slug: str,
        data: EventUpdateData,
        publication: PublicationIntent | None = None,
        cover_design: CoverDesignDraft | None = None,
    ) -> None:
        """Write the patch onto the event, and keep the design of a new cover beside it.

        ``cover_design`` comes only with a cover the designer made; it is kept
        in the same transaction, so a refused update keeps no design.
        """
        current_event = self._repos.events.read_by_slug(slug, sphere_id)
        if publication is not None:
            visibility, publication_time = resolve_publication(
                intent=publication,
                event=current_event,
                start_time=data.get("start_time", current_event.start_time),
                now=datetime.now(tz=UTC),
            )
            data = {
                **data,
                "visibility": visibility,
                "publication_time": publication_time,
            }
        _check_dates(current_event, data)
        # The unique (sphere, slug) index is the only authority on slug
        # collisions: a pre-flight read loses the race against a concurrent
        # rename and the write then fails anyway. Let it fail, then ask why.
        try:
            with self._transaction.savepoint():
                self._repos.events.update(current_event.pk, data)
        except DatabaseConstraintError as exc:
            # The same table also carries a date-range check constraint, so
            # only re-label the failure when another event really holds the
            # slug now; anything else keeps its own error.
            if self._slug_held_by_other(
                slug=data.get("slug"), sphere_id=sphere_id, own_slug=current_event.slug
            ):
                raise EventSlugConflictError from exc
            raise
        if "parley_enabled" in data and event_chat_may_close(
            was=current_event.parley_enabled, becomes=data["parley_enabled"]
        ):
            logger.info(
                "parley event chat changed: event=%s to=%s",
                current_event.pk,
                data["parley_enabled"],
            )
            self._chat.revoke_event(event_id=current_event.pk)
        if cover_design is not None:
            self._keep_design(event_id=current_event.pk, draft=cover_design)

    def _keep_design(self, *, event_id: int, draft: CoverDesignDraft) -> None:
        with self._transaction.atomic():
            design_id = self._repos.cover_designs.create(
                event_id=EventId(event_id),
                data=draft.data,
                preview=draft.preview,
                assets=draft.assets,
            )
        logger.info(
            "cover design saved: event=%s design=%s images=%s layers=%s",
            event_id,
            design_id,
            len(draft.assets),
            len(draft.data.layers),
        )

    def _slug_held_by_other(
        self, *, slug: str | None, sphere_id: int, own_slug: str
    ) -> bool:
        if slug is None or slug == own_slug:
            return False
        return self._repos.events.slug_exists(sphere_id, slug)

    def get_display_context(
        self, *, sphere_id: int, slug: str
    ) -> EventDisplaySettingsContextDTO:
        event = self._repos.events.read_by_slug(slug, sphere_id)
        fields = self._repos.session_fields.list_by_event(event.pk)
        public_fields = [field for field in fields if field.is_public]
        return EventDisplaySettingsContextDTO(
            fields=public_fields,
            shown_on_cards_ids=[f.pk for f in public_fields if f.show_on_cards],
            has_any_fields=bool(fields),
        )

    def update_shown_on_cards(
        self, *, sphere_id: int, slug: str, selected_ids: list[int]
    ) -> None:
        event = self._repos.events.read_by_slug(slug, sphere_id)
        with self._transaction.atomic():
            self._repos.session_fields.show_on_cards_only(event.pk, selected_ids)
        logger.info(
            "Event %s requested session fields %s on cards", event.pk, selected_ids
        )

    def get_proposal_settings(
        self, *, sphere_id: int, slug: str
    ) -> EventProposalSettingsDTO:
        event = self._repos.events.read_by_slug(slug, sphere_id)
        return self._repos.event_proposal_settings.read_or_create_by_event(event.pk)

    def update_proposal_settings(
        self, *, sphere_id: int, slug: str, data: ProposalSettingsUpdateData
    ) -> None:
        event = self._repos.events.read_by_slug(slug, sphere_id)
        start_time = data["proposal_start_time"]
        end_time = data["proposal_end_time"]
        dates: EventUpdateData = {
            "proposal_start_time": start_time,
            "proposal_end_time": end_time,
        }
        with self._transaction.atomic():
            self._repos.event_proposal_settings.update_description(
                event.pk, data["description"]
            )
            self._repos.events.update(event.pk, dates)
            self._repos.event_proposal_settings.update_allow_anonymous_proposals(
                event.pk, allow=data["allow_anonymous_proposals"]
            )
            if data["apply_dates_to_categories"]:
                categories = self._repos.proposal_categories.list_by_event(event.pk)
                for category in categories:
                    self._repos.proposal_categories.update(
                        category.pk, {"start_time": start_time, "end_time": end_time}
                    )
