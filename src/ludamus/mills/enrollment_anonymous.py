"""Anonymous enrollment: a code in the URL stands in for an account.

Owns its decisions and transactional boundary, delegating IO to injected
ports so the logic stays unit-testable with fakes.
"""

from __future__ import annotations

from secrets import token_urlsafe
from typing import TYPE_CHECKING

from ludamus.mills.enrollment_seats import SeatDesk
from ludamus.mills.enrollment_windows import EnrollmentPolicy
from ludamus.mills.user import build_anonymous_user
from ludamus.pacts.enrollment import (
    OCCUPYING_PARTICIPATION_STATUSES,
    AnonymousActivationDTO,
    AnonymousCancelResultDTO,
    AnonymousEnrollmentError,
    AnonymousEnrollmentErrorCode,
    AnonymousEnrollmentServiceProtocol,
    AnonymousEnrollOutcome,
    AnonymousEnrollPageDTO,
    AnonymousEnrollResultDTO,
    AnonymousLoadDTO,
    AnonymousSessionContextDTO,
    SessionParticipationStatus,
)
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.user import UserData, UserDTO

if TYPE_CHECKING:
    from ludamus.pacts.enrollment import (
        AnonymousEnrollmentRepositoryProtocol,
        AnonymousEnrollmentRequestDTO,
        WaitlistPromotionServiceProtocol,
    )
    from ludamus.pacts.services import TransactionProtocol
    from ludamus.pacts.user import UserRepositoryProtocol


class AnonymousEnrollmentService(AnonymousEnrollmentServiceProtocol):
    SLUG_TEMPLATE = "code_{code}"

    def __init__(
        self,
        *,
        transaction: TransactionProtocol,
        user_repository: UserRepositoryProtocol,
        enrollment_repository: AnonymousEnrollmentRepositoryProtocol,
        waitlist_promotion: WaitlistPromotionServiceProtocol,
    ) -> None:
        self._transaction = transaction
        self._user_repository = user_repository
        self._enrollment_repository = enrollment_repository
        self._seats = SeatDesk(enrollment_repository)
        self._waitlist_promotion = waitlist_promotion

    def get_user_by_code(self, code: str) -> UserDTO:
        slug = self.SLUG_TEMPLATE.format(code=code)
        user = self._user_repository.read(slug)
        return UserDTO.model_validate(user)

    def build_user(self, code: str) -> UserData:
        return build_anonymous_user(self.SLUG_TEMPLATE.format(code=code))

    def activate(self, *, event_slug: str) -> AnonymousActivationDTO:
        try:
            event = self._enrollment_repository.read_event(event_slug)
        except NotFoundError:
            raise AnonymousEnrollmentError(
                AnonymousEnrollmentErrorCode.EVENT_NOT_FOUND
            ) from None
        policy = EnrollmentPolicy.for_anonymous(event.active_windows)
        if not policy.can_enroll:
            raise AnonymousEnrollmentError(
                AnonymousEnrollmentErrorCode.NOT_AVAILABLE_FOR_EVENT,
                event_slug=event.slug,
            )
        code = token_urlsafe(4).lower()
        self._user_repository.create(self.build_user(code))
        return AnonymousActivationDTO(
            code=code, event_id=event.event_id, event_slug=event.slug
        )

    def get_enroll_page(
        self, enrollment_request: AnonymousEnrollmentRequestDTO
    ) -> AnonymousEnrollPageDTO:
        session, user = self._validate(enrollment_request)
        status = self._enrollment_repository.read_participation_status(
            session_id=session.session_id, user_id=user.pk
        )
        if status is None and not session.allows_anonymous_enrollment:
            raise AnonymousEnrollmentError(
                AnonymousEnrollmentErrorCode.ENROLLMENT_CLOSED,
                event_slug=session.event_slug,
            )
        return AnonymousEnrollPageDTO(
            session=session,
            user_name=user.full_name,
            anonymous_code=user.slug.removeprefix("code_"),
            needs_user_data=not user.name,
            enrollment_status=status,
        )

    def enroll(
        self, enrollment_request: AnonymousEnrollmentRequestDTO, name: str
    ) -> AnonymousEnrollResultDTO:
        session = self._session_context(enrollment_request)
        self._require_open(session, enrollment_request)
        user = self._user_for(enrollment_request, session)
        self._require_name(user, name)
        with self._transaction.atomic():
            seating = self._seats.lock_session(session.session_id)
            self._seats.lock_people(
                session_id=session.session_id, user_ids=[user.pk], refills=False
            )
            self._update_name(user, name)
            if self._enrollment_repository.conflicted_user_ids(
                session_id=session.session_id, user_ids=[user.pk]
            ):
                return AnonymousEnrollResultDTO(
                    outcome=AnonymousEnrollOutcome.CONFLICT,
                    session_title=session.title,
                    event_slug=session.event_slug,
                )
            policy = EnrollmentPolicy.for_anonymous(seating.eligible_windows)
            if not policy.can_enroll:
                raise AnonymousEnrollmentError(
                    AnonymousEnrollmentErrorCode.ENROLLMENT_CLOSED,
                    event_slug=session.event_slug,
                )
            outcome = self._take_seat(
                session_id=session.session_id,
                user=user,
                has_room=bool(SeatDesk.room(policy, seating)),
            )
        return AnonymousEnrollResultDTO(
            outcome=outcome, session_title=seating.title, event_slug=session.event_slug
        )

    def _take_seat(
        self, *, session_id: int, user: UserDTO, has_room: bool
    ) -> AnonymousEnrollOutcome:
        if has_room:
            self._enrollment_repository.seat(
                session_id=session_id,
                user_id=user.pk,
                status=SessionParticipationStatus.CONFIRMED,
                party_id=None,
            )
            return AnonymousEnrollOutcome.ENROLLED
        # A full session waitlists a newcomer and leaves a row already there
        # as it is: a replayed submit must not trade a seat for a place in
        # the queue.
        if user.pk not in self._enrollment_repository.read_statuses(
            session_id=session_id, user_ids=[user.pk]
        ):
            self._enrollment_repository.seat(
                session_id=session_id,
                user_id=user.pk,
                status=SessionParticipationStatus.WAITING,
                party_id=None,
            )
        return AnonymousEnrollOutcome.WAITLISTED

    def cancel(
        self, enrollment_request: AnonymousEnrollmentRequestDTO, name: str
    ) -> AnonymousCancelResultDTO:
        session, user = self._validate(enrollment_request)
        self._require_name(user, name)
        with self._transaction.atomic():
            seating = self._seats.lock_session(session.session_id)
            # The waiters too: the refill below runs in this request's
            # transaction and must ask for no row this one does not hold yet.
            self._seats.lock_people(
                session_id=session.session_id, user_ids=[user.pk], refills=True
            )
            self._update_name(user, name)
            status = self._enrollment_repository.release(
                session_id=session.session_id, user_id=user.pk
            )
        # A freed confirmed (or held offered) seat promotes/offers the next
        # waiter, who is notified by the promotion service after the mutation
        # commits.
        if status in OCCUPYING_PARTICIPATION_STATUSES:
            self._waitlist_promotion.fill_freed_seats(session_id=session.session_id)
        return AnonymousCancelResultDTO(
            cancelled=status is not None,
            session_title=seating.title,
            event_slug=session.event_slug,
        )

    def load_by_code(self, *, code: str) -> AnonymousLoadDTO:
        try:
            user = self.get_user_by_code(code)
        except NotFoundError:
            raise AnonymousEnrollmentError(
                AnonymousEnrollmentErrorCode.USER_NOT_FOUND
            ) from None
        load = self._enrollment_repository.first_enrollment_event(user.pk)
        if load is None:
            raise AnonymousEnrollmentError(AnonymousEnrollmentErrorCode.NO_ENROLLMENTS)
        return load

    def event_slug_by_id(self, event_id: int) -> str | None:
        return self._enrollment_repository.event_slug_by_id(event_id)

    def _validate(
        self, enrollment_request: AnonymousEnrollmentRequestDTO
    ) -> tuple[AnonymousSessionContextDTO, UserDTO]:
        session = self._session_context(enrollment_request)
        return session, self._user_for(enrollment_request, session)

    def _session_context(
        self, enrollment_request: AnonymousEnrollmentRequestDTO
    ) -> AnonymousSessionContextDTO:
        request = enrollment_request
        try:
            raw_session = self._enrollment_repository.read_session(
                session_id=request.session_id,
                event_slug=request.event_slug,
                site_id=request.site_id,
            )
        except NotFoundError:
            raise AnonymousEnrollmentError(
                AnonymousEnrollmentErrorCode.SESSION_NOT_FOUND
            ) from None
        hidden = raw_session.has_agenda_item and not raw_session.is_publicly_scheduled
        # Before every other refusal: numeric session ids are enumerable, so a
        # hidden session answers a stranger exactly as a missing one does. A
        # place taken before it was hidden can still be given back.
        if hidden and not self._holds_place(request):
            raise AnonymousEnrollmentError(
                AnonymousEnrollmentErrorCode.SESSION_NOT_FOUND
            )
        policy = EnrollmentPolicy.for_anonymous(raw_session.eligible_windows)
        session = AnonymousSessionContextDTO.from_session(
            session=raw_session,
            allows_anonymous_enrollment=(
                raw_session.has_agenda_item and not hidden and policy.can_enroll
            ),
            effective_participants_limit=policy.effective_participants_limit(
                participants_limit=raw_session.participants_limit
            ),
        )
        if (
            request.anonymous_event_id is None
            or session.event_id != request.anonymous_event_id
        ):
            raise AnonymousEnrollmentError(
                AnonymousEnrollmentErrorCode.NOT_FOR_THIS_SESSION,
                event_slug=self._anonymous_event_slug(request),
            )
        return session

    def _holds_place(self, request: AnonymousEnrollmentRequestDTO) -> bool:
        if not request.code:
            return False
        try:
            user = self.get_user_by_code(request.code)
        except NotFoundError:
            return False
        return (
            self._enrollment_repository.read_participation_status(
                session_id=request.session_id, user_id=user.pk
            )
            is not None
        )

    def _require_open(
        self,
        session: AnonymousSessionContextDTO,
        request: AnonymousEnrollmentRequestDTO,
    ) -> None:
        if not session.has_agenda_item:
            raise AnonymousEnrollmentError(
                AnonymousEnrollmentErrorCode.NO_ENROLLMENT_CONFIG,
                event_slug=self._anonymous_event_slug(request),
            )
        if not session.allows_anonymous_enrollment:
            raise AnonymousEnrollmentError(
                AnonymousEnrollmentErrorCode.ENROLLMENT_CLOSED,
                event_slug=session.event_slug,
            )

    def _user_for(
        self,
        enrollment_request: AnonymousEnrollmentRequestDTO,
        session: AnonymousSessionContextDTO,
    ) -> UserDTO:
        request = enrollment_request
        if not request.code:
            raise AnonymousEnrollmentError(AnonymousEnrollmentErrorCode.SESSION_EXPIRED)
        try:
            user = self.get_user_by_code(request.code)
        except NotFoundError:
            raise AnonymousEnrollmentError(
                AnonymousEnrollmentErrorCode.USER_NOT_FOUND
            ) from None
        if (
            not session.has_agenda_item
            and self._enrollment_repository.read_participation_status(
                session_id=session.session_id, user_id=user.pk
            )
            is None
        ):
            raise AnonymousEnrollmentError(
                AnonymousEnrollmentErrorCode.NO_ENROLLMENT_CONFIG,
                event_slug=self._anonymous_event_slug(request),
            )
        return user

    def _anonymous_event_slug(
        self, enrollment_request: AnonymousEnrollmentRequestDTO
    ) -> str | None:
        if enrollment_request.anonymous_event_id is None:
            return None
        return self._enrollment_repository.event_slug_by_id(
            enrollment_request.anonymous_event_id
        )

    @staticmethod
    def _require_name(user: UserDTO, name: str) -> None:
        if not (name or user.name):
            raise AnonymousEnrollmentError(AnonymousEnrollmentErrorCode.NAME_REQUIRED)

    def _update_name(self, user: UserDTO, name: str) -> None:
        # Under the seat locks: the write locks this person's row, and every
        # row a seat transaction locks comes from its one ordered statement.
        if name:
            user.name = name
            self._user_repository.update(user.slug, UserData(name=name))
