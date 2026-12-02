from functools import cached_property

from ludamus.links.db.django import repositories
from ludamus.links.db.django.agenda_item import AgendaItemRepository
from ludamus.links.db.django.announcements import AnnouncementFanoutRepository
from ludamus.links.db.django.billing import SpherePlanRepository
from ludamus.links.db.django.bookmarks import BookmarkRepository
from ludamus.links.db.django.content_change_log import ContentChangeLogRepository
from ludamus.links.db.django.cover_designs import CoverDesignRepository
from ludamus.links.db.django.enrollment import (
    AnonymousEnrollmentRepository,
    EnrollmentParticipationRepository,
    EnrollmentWindowRepository,
    MemberEnrollmentRepository,
    ParticipationPromotionRepository,
)
from ludamus.links.db.django.erasure import AccountErasureRepository
from ludamus.links.db.django.event_deletion import EventDeletionRepository
from ludamus.links.db.django.external_tools import ExternalToolRepository
from ludamus.links.db.django.facilitator_change_log import (
    FacilitatorChangeLogRepository,
)
from ludamus.links.db.django.guild import GuildRepository
from ludamus.links.db.django.listing import ListingRepository, ListingResponseRepository
from ludamus.links.db.django.moderation import (
    ActiveRecipientsRepository,
    ChatReportRepository,
    ContentNoticeRepository,
    ModerationCaseRepository,
    StatementOfReasonsRepository,
)
from ludamus.links.db.django.notification_inbox import NotificationReadRepository
from ludamus.links.db.django.notifications import NotificationSubscriptionRepository
from ludamus.links.db.django.parley import ParleyRepository
from ludamus.links.db.django.parley_conversations import ParleyConversationRepository
from ludamus.links.db.django.parley_mentions import ParleyMentionRepository
from ludamus.links.db.django.parley_owned_chats import (
    EncounterChatRepository,
    PartyChatRepository,
)
from ludamus.links.db.django.party import PartyRepository
from ludamus.links.db.django.printables import PrintablesReminderRepository
from ludamus.links.db.django.repositories.encounter import EncounterInviteeRepository
from ludamus.links.db.django.repositories.session_cards import EventScheduleRepository
from ludamus.links.db.django.safety import EventBanRepository, ShadowbanRepository
from ludamus.links.db.django.schedule_change_log import ScheduleChangeLogRepository
from ludamus.links.db.django.sphere_subscriptions import SphereSubscriptionRepository
from ludamus.links.db.django.staff_cases import StaffCaseRepository
from ludamus.links.db.django.tags import TagRepository
from ludamus.links.db.django.team import SphereTeamRepository
from ludamus.links.db.django.tickets import (
    PayoutAccountRepository,
    TicketOrderRepository,
    TicketTypeRepository,
)
from ludamus.links.db.django.users import (
    ClaimRepository,
    CompanionRepository,
    EmailVerificationReminderRepository,
    UserRepository,
)
from ludamus.pacts.user import UserType


class Repositories:
    """Lazy flat repository registry.

    Internal to inits — never imported from gates. Mills services receive
    specific repo protocols from this tree, not the tree itself.
    """

    @cached_property
    def personal_data_fields(self) -> repositories.PersonalDataFieldRepository:
        return repositories.PersonalDataFieldRepository()

    @cached_property
    def personal_data_field_values(
        self,
    ) -> repositories.PersonalDataFieldValueRepository:
        return repositories.PersonalDataFieldValueRepository()

    @cached_property
    def event_panel_settings(self) -> repositories.EventPanelSettingsRepository:
        return repositories.EventPanelSettingsRepository()

    @cached_property
    def proposal_categories(self) -> repositories.ProposalCategoryRepository:
        return repositories.ProposalCategoryRepository()

    @cached_property
    def connections(self) -> repositories.ConnectionsRepository:
        return repositories.ConnectionsRepository()

    @cached_property
    def claims(self) -> ClaimRepository:
        return ClaimRepository()

    @cached_property
    def guilds(self) -> GuildRepository:
        return GuildRepository()

    @cached_property
    def sphere_team(self) -> SphereTeamRepository:
        return SphereTeamRepository()

    @cached_property
    def parties(self) -> PartyRepository:
        return PartyRepository()

    @cached_property
    def tags(self) -> TagRepository:
        return TagRepository()

    @cached_property
    def listings(self) -> ListingRepository:
        return ListingRepository()

    @cached_property
    def listing_responses(self) -> ListingResponseRepository:
        return ListingResponseRepository()

    @cached_property
    def party_session_history(self) -> repositories.PartySessionHistoryRepository:
        return repositories.PartySessionHistoryRepository()

    @cached_property
    def announcements(self) -> repositories.AnnouncementsRepository:
        return repositories.AnnouncementsRepository()

    @cached_property
    def event_integrations(self) -> repositories.EventIntegrationsRepository:
        return repositories.EventIntegrationsRepository()

    @cached_property
    def spheres(self) -> repositories.SphereRepository:
        return repositories.SphereRepository()

    @cached_property
    def events(self) -> repositories.EventRepository:
        return repositories.EventRepository()

    @cached_property
    def event_deletion(self) -> EventDeletionRepository:
        return EventDeletionRepository()

    @cached_property
    def landing_stats(self) -> repositories.LandingStatsRepository:
        return repositories.LandingStatsRepository()

    @cached_property
    def event_proposal_settings(self) -> repositories.EventProposalSettingsRepository:
        return repositories.EventProposalSettingsRepository()

    @cached_property
    def reusable_sessions(self) -> repositories.ReusableSessionRepository:
        return repositories.ReusableSessionRepository()

    @cached_property
    def sessions(self) -> repositories.SessionRepository:
        return repositories.SessionRepository()

    @cached_property
    def event_schedule(self) -> EventScheduleRepository:
        return EventScheduleRepository()

    @cached_property
    def session_fields(self) -> repositories.SessionFieldRepository:
        return repositories.SessionFieldRepository()

    @cached_property
    def participation_promotion(self) -> ParticipationPromotionRepository:
        return ParticipationPromotionRepository()

    @cached_property
    def anonymous_enrollment(self) -> AnonymousEnrollmentRepository:
        return AnonymousEnrollmentRepository()

    @cached_property
    def member_enrollment(self) -> MemberEnrollmentRepository:
        return MemberEnrollmentRepository()

    @cached_property
    def enrollment_participations(self) -> EnrollmentParticipationRepository:
        return EnrollmentParticipationRepository()

    @cached_property
    def enrollment_configs(self) -> repositories.EnrollmentConfigRepository:
        return repositories.EnrollmentConfigRepository()

    @cached_property
    def enrollment_windows(self) -> EnrollmentWindowRepository:
        return EnrollmentWindowRepository()

    @cached_property
    def active_users(self) -> UserRepository:
        return UserRepository(user_type=UserType.ACTIVE)

    @cached_property
    def anonymous_users(self) -> UserRepository:
        return UserRepository(user_type=UserType.ANONYMOUS)

    @cached_property
    def companions(self) -> CompanionRepository:
        return CompanionRepository()

    @cached_property
    def notifications(self) -> NotificationReadRepository:
        return NotificationReadRepository()

    @cached_property
    def notification_subscriptions(self) -> NotificationSubscriptionRepository:
        return NotificationSubscriptionRepository()

    @cached_property
    def announcement_fanout(self) -> AnnouncementFanoutRepository:
        return AnnouncementFanoutRepository()

    @cached_property
    def printables_reminders(self) -> PrintablesReminderRepository:
        return PrintablesReminderRepository()

    @cached_property
    def verification_reminders(self) -> EmailVerificationReminderRepository:
        return EmailVerificationReminderRepository()

    @cached_property
    def dashboard(self) -> repositories.DashboardRepository:
        return repositories.DashboardRepository()

    @cached_property
    def sphere_subscriptions(self) -> SphereSubscriptionRepository:
        return SphereSubscriptionRepository()

    @cached_property
    def agenda_items(self) -> AgendaItemRepository:
        return AgendaItemRepository()

    @cached_property
    def schedule_change_logs(self) -> ScheduleChangeLogRepository:
        return ScheduleChangeLogRepository()

    @cached_property
    def content_change_logs(self) -> ContentChangeLogRepository:
        return ContentChangeLogRepository()

    @cached_property
    def facilitator_change_logs(self) -> FacilitatorChangeLogRepository:
        return FacilitatorChangeLogRepository()

    @cached_property
    def spaces(self) -> repositories.SpaceRepository:
        return repositories.SpaceRepository()

    @cached_property
    def event_setup(self) -> repositories.EventSetupRepository:
        return repositories.EventSetupRepository()

    @cached_property
    def space_tree(self) -> repositories.SpaceTreeRepository:
        return repositories.SpaceTreeRepository()

    @cached_property
    def event_maps(self) -> repositories.EventMapRepository:
        return repositories.EventMapRepository()

    @cached_property
    def time_slots(self) -> repositories.TimeSlotRepository:
        return repositories.TimeSlotRepository()

    @cached_property
    def tracks(self) -> repositories.TrackRepository:
        return repositories.TrackRepository()

    @cached_property
    def facilitators(self) -> repositories.FacilitatorRepository:
        return repositories.FacilitatorRepository()

    @cached_property
    def import_log_entries(self) -> repositories.ImportLogEntryRepository:
        return repositories.ImportLogEntryRepository()

    @cached_property
    def shadowban(self) -> ShadowbanRepository:
        return ShadowbanRepository()

    @cached_property
    def event_bans(self) -> EventBanRepository:
        return EventBanRepository()

    @cached_property
    def bookmarks(self) -> BookmarkRepository:
        return BookmarkRepository()

    @cached_property
    def cover_designs(self) -> CoverDesignRepository:
        return CoverDesignRepository()

    @cached_property
    def external_tools(self) -> ExternalToolRepository:
        return ExternalToolRepository()

    @cached_property
    def discounts(self) -> repositories.DiscountRepository:
        return repositories.DiscountRepository()

    @cached_property
    def discount_rules(self) -> repositories.DiscountRuleRepository:
        return repositories.DiscountRuleRepository()

    @cached_property
    def encounters(self) -> repositories.EncounterRepository:
        return repositories.EncounterRepository()

    @cached_property
    def encounter_rsvps(self) -> repositories.EncounterRSVPRepository:
        return repositories.EncounterRSVPRepository()

    @cached_property
    def parley(self) -> ParleyRepository:
        return ParleyRepository()

    @cached_property
    def parley_conversations(self) -> ParleyConversationRepository:
        return ParleyConversationRepository()

    @cached_property
    def party_chats(self) -> PartyChatRepository:
        return PartyChatRepository()

    @cached_property
    def encounter_chats(self) -> EncounterChatRepository:
        return EncounterChatRepository()

    @cached_property
    def parley_mentions(self) -> ParleyMentionRepository:
        return ParleyMentionRepository()

    @cached_property
    def encounter_invitees(self) -> EncounterInviteeRepository:
        return EncounterInviteeRepository()

    @cached_property
    def ticket_types(self) -> TicketTypeRepository:
        return TicketTypeRepository()

    @cached_property
    def ticket_orders(self) -> TicketOrderRepository:
        return TicketOrderRepository()

    @cached_property
    def payout_accounts(self) -> PayoutAccountRepository:
        return PayoutAccountRepository()

    @cached_property
    def sphere_plans(self) -> SpherePlanRepository:
        return SpherePlanRepository()

    @cached_property
    def account_erasure(self) -> AccountErasureRepository:
        return AccountErasureRepository()

    @cached_property
    def staff_cases(self) -> StaffCaseRepository:
        return StaffCaseRepository()

    @cached_property
    def moderation_cases(self) -> ModerationCaseRepository:
        return ModerationCaseRepository()

    @cached_property
    def content_notices(self) -> ContentNoticeRepository:
        return ContentNoticeRepository()

    @cached_property
    def chat_reports(self) -> ChatReportRepository:
        return ChatReportRepository()

    @cached_property
    def statements_of_reasons(self) -> StatementOfReasonsRepository:
        return StatementOfReasonsRepository()

    @cached_property
    def active_recipients(self) -> ActiveRecipientsRepository:
        return ActiveRecipientsRepository()
