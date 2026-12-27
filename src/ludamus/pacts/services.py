"""Service-side infrastructure and navigation protocols.

Holds the cross-cutting protocols that describe how mills services are wired
and reached from gates: the transaction adapter and the flat
`request.services` namespace.
"""

from dataclasses import dataclass
from typing import TYPE_CHECKING, Protocol

from ludamus.pacts.sphere import SphereVisibility

if TYPE_CHECKING:
    from contextlib import AbstractContextManager

    from ludamus.pacts.billing import PlanServiceProtocol
    from ludamus.pacts.bookmarks import BookmarkServiceProtocol
    from ludamus.pacts.cover_designs import CoverDesignServiceProtocol
    from ludamus.pacts.dashboard import (
        DashboardServiceProtocol,
        SphereSubscriptionServiceProtocol,
    )
    from ludamus.pacts.discounts import DiscountsServiceProtocol
    from ludamus.pacts.encounter import (
        EncounterReplyServiceProtocol,
        EncounterServiceProtocol,
    )
    from ludamus.pacts.enrollment import (
        AnonymousEnrollmentServiceProtocol,
        EnrollmentServiceProtocol,
        EnrollmentSettingsServiceProtocol,
        WaitlistPromotionServiceProtocol,
    )
    from ludamus.pacts.enrollment_member import MemberEnrollmentServiceProtocol
    from ludamus.pacts.errata import ErrataServiceProtocol
    from ludamus.pacts.event import (
        EventConfirmationsServiceProtocol,
        EventPanelServiceProtocol,
        EventsServiceProtocol,
        LandingServiceProtocol,
        PanelTimeSlotsServiceProtocol,
    )
    from ludamus.pacts.event_deletion import EventDeletionServiceProtocol
    from ludamus.pacts.event_page import EventScheduleServiceProtocol
    from ludamus.pacts.event_settings import EventSettingsServiceProtocol
    from ludamus.pacts.external_tools import ExternalToolServiceProtocol
    from ludamus.pacts.guild import GuildServiceProtocol
    from ludamus.pacts.ids import SiteId, SphereId, UserId
    from ludamus.pacts.integrations import EventIntegrationsServiceProtocol
    from ludamus.pacts.konwencik import KonwencikExportServiceProtocol
    from ludamus.pacts.listing import ListingServiceProtocol
    from ludamus.pacts.maps import EventMapsServiceProtocol
    from ludamus.pacts.mcp import McpAuthorizationServiceProtocol
    from ludamus.pacts.moderation import (
        ActiveRecipientsServiceProtocol,
        ChatReportIntakeServiceProtocol,
        ModerationDecisionServiceProtocol,
        NoticeServiceProtocol,
        StatementOfReasonsServiceProtocol,
    )
    from ludamus.pacts.notifications import (
        NotificationsServiceProtocol,
        NotificationSubscriptionsServiceProtocol,
    )
    from ludamus.pacts.panel import (
        FacilitatorPanelServiceProtocol,
        ProposalPageServiceProtocol,
        ProposalPanelServiceProtocol,
    )
    from ludamus.pacts.parley import (
        ParleyConversationServiceProtocol,
        ParleyOwnedChatProtocol,
        ParleyRevocationServiceProtocol,
        ParleyServiceProtocol,
    )
    from ludamus.pacts.parley_mentions import ParleyMentionMailServiceProtocol
    from ludamus.pacts.party import PartyServiceProtocol
    from ludamus.pacts.printing import (
        PrintablesReminderServiceProtocol,
        PrintMaterialsServiceProtocol,
    )
    from ludamus.pacts.proposal_categories import ProposalCategoriesServiceProtocol
    from ludamus.pacts.propose import (
        CFPPersonalDataFieldServiceProtocol,
        CFPSessionFieldServiceProtocol,
        ImportFieldLayoutServiceProtocol,
        ImportLogServiceProtocol,
        PersonalDataFieldValueServiceProtocol,
        ProposalCategorySettingsServiceProtocol,
        ProposalImportServiceProtocol,
        ProposeSessionServiceProtocol,
    )
    from ludamus.pacts.safety import EventBanServiceProtocol, ShadowbanServiceProtocol
    from ludamus.pacts.session_cards import (
        PartySessionHistoryServiceProtocol,
        SessionModalServiceProtocol,
    )
    from ludamus.pacts.sessions import (
        ProposalAcceptanceServiceProtocol,
        ProposalStatusServiceProtocol,
        SessionConfirmationServiceProtocol,
        SessionContentEditServiceProtocol,
        SessionDeletionServiceProtocol,
        SessionSelfEditServiceProtocol,
    )
    from ludamus.pacts.sphere import (
        AnnouncementsServiceProtocol,
        ConnectionsServiceProtocol,
        SitesServiceProtocol,
        SpherePanelServiceProtocol,
        SphereProvisioningServiceProtocol,
    )
    from ludamus.pacts.staff_cases import StaffCaseServiceProtocol
    from ludamus.pacts.tags import TagServiceProtocol
    from ludamus.pacts.team import SphereTeamServiceProtocol
    from ludamus.pacts.tickets import (
        PayoutServiceProtocol,
        TicketPanelServiceProtocol,
        TicketSalesServiceProtocol,
    )
    from ludamus.pacts.timetable import (
        ConflictDetectionServiceProtocol,
        SessionPlacementServiceProtocol,
        TimetableOverviewServiceProtocol,
        TimetableServiceProtocol,
    )
    from ludamus.pacts.tracks import TracksPanelServiceProtocol
    from ludamus.pacts.user import (
        ClaimServiceProtocol,
        CompanionsServiceProtocol,
        CrowdAuthServiceProtocol,
        EmailVerificationServiceProtocol,
        ProfileServiceProtocol,
    )
    from ludamus.pacts.venues import SpaceTreeServiceProtocol, VenuesServiceProtocol


class DatabaseConstraintError(Exception):
    """A DB integrity/data constraint was violated inside a `savepoint()`.

    Surfaced as a recoverable domain error so callers can record the failure
    and continue instead of letting a raw database exception abort the whole
    transaction.
    """


class TransactionProtocol(Protocol):
    @staticmethod
    def atomic() -> AbstractContextManager[None]: ...

    # NOTE: commits on exit, and refuses to open inside another transaction.
    @staticmethod
    def durable() -> AbstractContextManager[None]: ...

    @staticmethod
    def savepoint() -> AbstractContextManager[None]: ...


class ServicesProtocol(Protocol):
    @property
    def parley(self) -> ParleyServiceProtocol: ...
    @property
    def parley_conversations(self) -> ParleyConversationServiceProtocol: ...
    @property
    def staff_cases(self) -> StaffCaseServiceProtocol: ...
    @property
    def parley_mentions(self) -> ParleyMentionMailServiceProtocol: ...
    @property
    def parley_party_chats(self) -> ParleyOwnedChatProtocol: ...
    @property
    def parley_encounter_chats(self) -> ParleyOwnedChatProtocol: ...
    @property
    def parley_revocations(self) -> ParleyRevocationServiceProtocol: ...
    @property
    def personal_data_fields(self) -> CFPPersonalDataFieldServiceProtocol: ...
    @property
    def session_fields(self) -> CFPSessionFieldServiceProtocol: ...
    @property
    def personal_data_field_values(self) -> PersonalDataFieldValueServiceProtocol: ...
    @property
    def proposal_category_settings(self) -> ProposalCategorySettingsServiceProtocol: ...
    @property
    def facilitator_panel(self) -> FacilitatorPanelServiceProtocol: ...
    @property
    def connections(self) -> ConnectionsServiceProtocol: ...
    @property
    def claims(self) -> ClaimServiceProtocol: ...
    @property
    def crowd_auth(self) -> CrowdAuthServiceProtocol: ...
    @property
    def email_verification(self) -> EmailVerificationServiceProtocol: ...
    @property
    def profile(self) -> ProfileServiceProtocol: ...
    @property
    def companions(self) -> CompanionsServiceProtocol: ...
    @property
    def guilds(self) -> GuildServiceProtocol: ...
    @property
    def sphere_team(self) -> SphereTeamServiceProtocol: ...
    @property
    def sphere_provisioning(self) -> SphereProvisioningServiceProtocol: ...
    @property
    def parties(self) -> PartyServiceProtocol: ...
    @property
    def party_session_history(self) -> PartySessionHistoryServiceProtocol: ...
    @property
    def session_modal(self) -> SessionModalServiceProtocol: ...
    @property
    def event_schedule(self) -> EventScheduleServiceProtocol: ...
    @property
    def announcements(self) -> AnnouncementsServiceProtocol: ...
    @property
    def events(self) -> EventsServiceProtocol: ...
    @property
    def event_panel(self) -> EventPanelServiceProtocol: ...
    @property
    def errata(self) -> ErrataServiceProtocol: ...
    @property
    def confirmations(self) -> EventConfirmationsServiceProtocol: ...
    @property
    def event_settings(self) -> EventSettingsServiceProtocol: ...
    @property
    def event_deletion(self) -> EventDeletionServiceProtocol: ...
    @property
    def panel_time_slots(self) -> PanelTimeSlotsServiceProtocol: ...
    @property
    def sphere_panel(self) -> SpherePanelServiceProtocol: ...
    @property
    def sites(self) -> SitesServiceProtocol: ...
    @property
    def landing(self) -> LandingServiceProtocol: ...
    @property
    def dashboard(self) -> DashboardServiceProtocol: ...
    @property
    def sphere_subscriptions(self) -> SphereSubscriptionServiceProtocol: ...
    @property
    def event_integrations(self) -> EventIntegrationsServiceProtocol: ...
    @property
    def session_self_edit(self) -> SessionSelfEditServiceProtocol: ...
    @property
    def session_confirmation(self) -> SessionConfirmationServiceProtocol: ...
    @property
    def session_content_edit(self) -> SessionContentEditServiceProtocol: ...
    @property
    def session_deletion(self) -> SessionDeletionServiceProtocol: ...
    @property
    def proposal_panel(self) -> ProposalPanelServiceProtocol: ...
    @property
    def proposal_page(self) -> ProposalPageServiceProtocol: ...
    @property
    def proposal_status(self) -> ProposalStatusServiceProtocol: ...
    @property
    def proposal_acceptance(self) -> ProposalAcceptanceServiceProtocol: ...
    @property
    def waitlist_promotion(self) -> WaitlistPromotionServiceProtocol: ...
    @property
    def anonymous_enrollment(self) -> AnonymousEnrollmentServiceProtocol: ...
    @property
    def notifications(self) -> NotificationsServiceProtocol: ...
    @property
    def notification_subscriptions(
        self,
    ) -> NotificationSubscriptionsServiceProtocol: ...
    @property
    def enrollment(self) -> EnrollmentServiceProtocol: ...
    @property
    def member_enrollment(self) -> MemberEnrollmentServiceProtocol: ...
    @property
    def enrollment_settings(self) -> EnrollmentSettingsServiceProtocol: ...
    @property
    def print_materials(self) -> PrintMaterialsServiceProtocol: ...
    @property
    def printables_reminder(self) -> PrintablesReminderServiceProtocol: ...
    @property
    def venues(self) -> VenuesServiceProtocol: ...
    @property
    def space_tree(self) -> SpaceTreeServiceProtocol: ...
    @property
    def event_maps(self) -> EventMapsServiceProtocol: ...
    @property
    def mcp_authorization(self) -> McpAuthorizationServiceProtocol: ...
    @property
    def shadowban(self) -> ShadowbanServiceProtocol: ...
    @property
    def event_bans(self) -> EventBanServiceProtocol: ...
    @property
    def notices(self) -> NoticeServiceProtocol: ...
    @property
    def chat_report_intake(self) -> ChatReportIntakeServiceProtocol: ...
    @property
    def statements_of_reasons(self) -> StatementOfReasonsServiceProtocol: ...
    @property
    def moderation_decisions(self) -> ModerationDecisionServiceProtocol: ...
    @property
    def active_recipients(self) -> ActiveRecipientsServiceProtocol: ...
    @property
    def bookmarks(self) -> BookmarkServiceProtocol: ...
    @property
    def cover_designs(self) -> CoverDesignServiceProtocol: ...
    @property
    def external_tools(self) -> ExternalToolServiceProtocol: ...
    @property
    def proposals_import(self) -> ProposalImportServiceProtocol: ...
    @property
    def import_log(self) -> ImportLogServiceProtocol: ...
    @property
    def import_field_layout(self) -> ImportFieldLayoutServiceProtocol: ...
    @property
    def discounts(self) -> DiscountsServiceProtocol: ...
    @property
    def konwencik_export(self) -> KonwencikExportServiceProtocol: ...
    @property
    def tags(self) -> TagServiceProtocol: ...
    @property
    def listings(self) -> ListingServiceProtocol: ...
    @property
    def propose_session(self) -> ProposeSessionServiceProtocol: ...
    @property
    def tracks_panel(self) -> TracksPanelServiceProtocol: ...
    @property
    def timetable(self) -> TimetableServiceProtocol: ...
    @property
    def session_placement(self) -> SessionPlacementServiceProtocol: ...
    @property
    def timetable_conflicts(self) -> ConflictDetectionServiceProtocol: ...
    @property
    def timetable_overview(self) -> TimetableOverviewServiceProtocol: ...
    @property
    def encounters(self) -> EncounterServiceProtocol: ...
    @property
    def encounter_replies(self) -> EncounterReplyServiceProtocol: ...
    @property
    def proposal_categories(self) -> ProposalCategoriesServiceProtocol: ...
    @property
    def payouts(self) -> PayoutServiceProtocol: ...
    @property
    def ticket_sales(self) -> TicketSalesServiceProtocol: ...
    @property
    def ticket_panel(self) -> TicketPanelServiceProtocol: ...
    @property
    def plan(self) -> PlanServiceProtocol: ...


@dataclass
class RequestContext:
    current_site_id: SiteId
    current_sphere_id: SphereId
    root_site_id: SiteId
    root_sphere_id: SphereId
    current_user_slug: str | None = None
    current_user_id: UserId | None = None
    current_sphere_visibility: SphereVisibility = SphereVisibility.PUBLIC


@dataclass
class AuthenticatedRequestContext(RequestContext):
    current_user_slug: str
    current_user_id: UserId


class RootRequestProtocol(Protocol):
    path: str
    services: ServicesProtocol
    context: RequestContext
