from __future__ import annotations

import re
from datetime import UTC, datetime, timedelta
from secrets import token_urlsafe
from typing import TYPE_CHECKING, ClassVar, Never, TypeVar, get_args
from urllib.parse import urlsplit
from uuid import uuid4

from django.conf import settings
from django.contrib.auth.models import AbstractBaseUser, PermissionsMixin, UserManager
from django.contrib.sites.models import Site
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import F, Q
from django.db.models.functions import Lower
from django.utils import timezone
from django.utils.timezone import localtime
from django.utils.translation import gettext_lazy as _
from unidecode import unidecode

from ludamus.links.db.django.uploads import unique_upload_to
from ludamus.pacts.availability import DayPart
from ludamus.pacts.billing import STANDARD_TICKET_FEE_BPS, PlanSource
from ludamus.pacts.board import BOARD_TITLE_MAX_LENGTH
from ludamus.pacts.discounts import DiscountKind, DiscountMethod
from ludamus.pacts.encounter import EncountersPolicy, InviteeStatus
from ludamus.pacts.enrollment import (
    OCCUPYING_PARTICIPATION_STATUSES,
    PromotionMode,
    SessionParticipationStatus,
    open_windows,
)
from ludamus.pacts.event import EventVisibility
from ludamus.pacts.fields import (
    DEFAULT_FIELD_MAX_LENGTH,
    PersonalFieldType,
    SessionFieldType,
)
from ludamus.pacts.images import ORIGINAL_FILENAME_MAX_LENGTH
from ludamus.pacts.listing import (
    LISTING_TEXT_MAX_LENGTH,
    LISTING_TITLE_MAX_LENGTH,
    ListingContact,
    ListingResponseStatus,
    ListingSeeking,
    ListingStatus,
)
from ludamus.pacts.moderation import (
    LEGAL_PROVISION_MAX_LENGTH,
    NOTICE_EXPLANATION_MAX_LENGTH,
    NOTICE_NAME_MAX_LENGTH,
    NOTICE_URL_MAX_LENGTH,
    CaseStatus,
    ModerationDecision,
    ModerationGround,
    ModerationStatus,
    NoticeCategory,
    case_reference,
)
from ludamus.pacts.notifications import NotificationKind, SubscriptionSource
from ludamus.pacts.party import PartyConsentMode, PartyMembershipStatus
from ludamus.pacts.propose import AccreditationType, ImportLogStatus
from ludamus.pacts.sessions import SessionStatus
from ludamus.pacts.sphere import SphereRole, SphereVisibility
from ludamus.pacts.tags import (
    TAG_NAME_MAX_LENGTH,
    TAG_PATH_SEPARATOR,
    TAG_SLUG_MAX_LENGTH,
)
from ludamus.pacts.team import INVITATION_NOTE_MAX_LENGTH
from ludamus.pacts.tickets import (
    DEFAULT_CURRENCY,
    GUEST_CLIENT_LENGTH,
    MAX_TICKET_PRICE,
    MIN_TICKET_PRICE,
    ORDER_REFERENCE_MAX_LENGTH,
    TICKET_TYPE_DESCRIPTION_MAX_LENGTH,
    TICKET_TYPE_NAME_MAX_LENGTH,
    OrderStatus,
)
from ludamus.pacts.timetable import ScheduleChangeAction
from ludamus.pacts.user import (
    MAX_AVATAR_URL_LENGTH,
    PROFILE_DISCORD_USERNAME_MAX_LENGTH,
    AgeBand,
    AvatarSource,
    UserType,
    public_display_name,
)

if TYPE_CHECKING:
    from collections.abc import Collection, Iterable, Iterator
    from enum import StrEnum


SPACE_MAX_DEPTH = 7  # root = depth 1; the tree may nest at most this deep
DEFAULT_NAME = "Andrzej"
# The one sentence for the leaf-parent rule: raised by Space.clean, carried to
# the tree UI on SpaceTreeNodeDTO.no_children_reason. One msgid, one source.
SPACE_NO_CHILDREN_REASON = _(
    "A space holding a scheduled session cannot contain other spaces."
)
# Every event owns at least one bookable space from the moment it is created, so
# no organizer flow has to stop and send the user off to the venue editor first.
# Organizers rename it; the name is only the starting point.
DEFAULT_SPACE_NAME = _("Main room")
# Why Delete is unavailable on a space, shown where the button would be. Next
# to the leaf-parent reason above so the rule and its sentence stay together.
SPACE_UNDELETABLE_REASON = _("Has scheduled sessions")


_SoftDeleteT = TypeVar("_SoftDeleteT", bound=models.Model)


class AliveManager(models.Manager[_SoftDeleteT]):
    # Default `objects` hides soft-deleted rows from every read, including reverse
    # relations like `category.sessions`; use `all_objects` to reach them.
    def get_queryset(self) -> models.QuerySet[_SoftDeleteT]:
        return super().get_queryset().filter(deleted_at__isnull=True)


class SoftDeleteModel(models.Model):
    # Null `deleted_at` = alive; a timestamp = deleted (reversible). The default
    # `objects` manager hides deleted rows; `all_objects` includes everything.
    deleted_at = models.DateTimeField(null=True, blank=True, db_index=True)

    objects: ClassVar = AliveManager()
    all_objects: ClassVar = models.Manager()

    class Meta:
        abstract = True

    def soft_delete(self) -> None:
        self.deleted_at = timezone.now()
        self.save(update_fields=["deleted_at"])

    def restore(self) -> None:
        self.deleted_at = None
        self.save(update_fields=["deleted_at"])


class User(AbstractBaseUser, PermissionsMixin):
    EMAIL_FIELD = "email"
    USERNAME_FIELD = "username"
    REQUIRED_FIELDS: ClassVar = ["email"]

    date_joined = models.DateTimeField(_("date joined"), default=timezone.now)
    email = models.EmailField(_("email address"), blank=True)
    email_verified = models.BooleanField(
        _("email verified"),
        default=False,
        help_text=_("The user proved control of this address."),
    )
    # The address being proven during a change; promoted to `email` when the
    # signed confirm link is redeemed, cleared on cancel.
    pending_email = models.EmailField(
        _("pending email address"), blank=True, default=""
    )
    # When the last verification link was mailed: resend throttle and re-nag
    # interval, one clock. Link expiry is carried by the signed token itself.
    email_verification_sent_at = models.DateTimeField(null=True, blank=True)
    is_active = models.BooleanField(
        _("active"),
        default=True,
        help_text=_(
            "Designates whether this user should be treated as active. "
            "Unselect this instead of deleting accounts."
        ),
    )
    is_staff = models.BooleanField(
        _("staff status"),
        default=False,
        help_text=_("Designates whether the user can log into this admin site."),
    )
    privacy_revision = models.UUIDField(default=uuid4, editable=False)
    age_band = models.CharField(
        max_length=16,
        choices=[(band.value, band.name) for band in AgeBand],
        default=AgeBand.UNKNOWN.value,
    )
    language = models.CharField(max_length=16, blank=True, default="")
    name = models.CharField(_("User name"), max_length=255, blank=True)
    slug = models.SlugField(unique=True, db_index=True)
    user_type = models.CharField(
        max_length=255,
        choices=[(t.value, t.name) for t in UserType],
        default=UserType.ACTIVE,
    )
    username = models.CharField(
        _("username"),
        max_length=150,
        unique=True,
        help_text=_(
            "Required. 150 characters or fewer. Letters, digits and @/./+/-/_ only."
        ),
        error_messages={"unique": _("A user with that username already exists.")},
    )
    discord_username = models.CharField(
        _("Discord username"),
        max_length=PROFILE_DISCORD_USERNAME_MAX_LENGTH,
        blank=True,
        help_text=_("Your Discord username for session coordination"),
    )
    avatar_url = models.URLField(
        _("Avatar URL"),
        max_length=MAX_AVATAR_URL_LENGTH,
        blank=True,
        default="",
        help_text=_("Profile avatar URL (e.g. from Auth0)"),
    )
    avatar_source = models.CharField(
        _("Avatar source"),
        max_length=16,
        choices=[(source.value, source.name) for source in AvatarSource],
        default=AvatarSource.PROVIDER.value,
        help_text=_("Which picture the member picked as their avatar"),
    )
    uploaded_avatar = models.ImageField(upload_to=unique_upload_to, blank=True)
    # Single-use handle that lets the intended person sign in and take over a
    # managed companion row as their own account. Mirrors the waitlist-offer
    # claim_token pattern. Empty for active accounts.
    claim_token = models.CharField(max_length=64, blank=True, default="", db_index=True)
    manager = models.ForeignKey(
        "self",
        blank=True,
        null=True,
        on_delete=models.CASCADE,
        related_name="connected",
    )
    shadowbanned: models.ManyToManyField[User, Shadowban] = models.ManyToManyField(
        "self",
        symmetrical=False,
        through="Shadowban",
        through_fields=("owner", "target"),
        related_name="shadowbanned_by",
        blank=True,
    )

    objects = UserManager()

    def __str__(self) -> str:
        return f"{self.name} <{self.email}>"

    def get_full_name(self) -> str:
        # Never surface a raw email as the public label — Auth0 password
        # signup often copies the address into `name`.
        return public_display_name(name=self.name, email=self.email) or DEFAULT_NAME

    @property
    def full_name(self) -> str:
        return self.get_full_name()

    @property
    def uploaded_avatar_url(self) -> str:
        return self.uploaded_avatar.url if self.uploaded_avatar else ""

    class Meta:
        db_table = "user"
        verbose_name = _("user")
        verbose_name_plural = _("users")

        constraints = (
            models.UniqueConstraint(
                Lower("email").desc(),
                name="constraint_unique_email_lower_no_null",
                condition=~Q(email=""),
            ),
        )


class Shadowban(models.Model):
    owner = models.ForeignKey(User, on_delete=models.CASCADE, related_name="+")
    target = models.ForeignKey(User, on_delete=models.CASCADE, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "shadowban"
        constraints = (
            models.CheckConstraint(
                condition=~Q(owner=F("target")), name="shadowban_owner_not_target"
            ),
            models.UniqueConstraint(
                fields=("owner", "target"), name="shadowban_unique_owner_target"
            ),
        )

    def __str__(self) -> str:
        return f"{self.owner_id} shadowbanned {self.target_id}"


REASON_MAX_LENGTH = 255  # EventBan.reason column width; reused by the safety repo


class ParleyConversation(models.Model):
    """A chat between people, apart from any sphere's rooms.

    Direct, a group, a party's, an encounter's or a staff case's thread.
    """

    class Kind(models.TextChoices):
        DIRECT = "direct"
        GROUP = "group"
        PARTY = "party"
        ENCOUNTER = "encounter"
        STAFF = "staff"

    kind = models.CharField(max_length=10, choices=Kind.choices)
    # NOTE: a party's chat, and the reports made in it, outlive the party, so
    # the party's id stays behind once the party is gone.
    party = models.OneToOneField(
        "Party",
        null=True,
        blank=True,
        on_delete=models.DO_NOTHING,
        db_constraint=False,
        related_name="parley_chat",
    )
    # NOTE: kept past the encounter for the same reason as `party`.
    encounter = models.OneToOneField(
        "Encounter",
        null=True,
        blank=True,
        on_delete=models.DO_NOTHING,
        db_constraint=False,
        related_name="parley_chat",
    )
    title = models.CharField(max_length=80, blank=True, default="")
    created_by = models.ForeignKey(
        User, null=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    # One direct conversation per pair: "<lower pk>:<higher pk>". Groups have
    # none, and any number of them may share members.
    pair_key = models.CharField(max_length=41, null=True, blank=True, unique=True)

    class Meta:
        db_table = "parley_conversation"

    def __str__(self) -> str:
        return f"Parley {self.kind} conversation {self.pk}"


class ParleyConversationMember(models.Model):
    class State(models.TextChoices):
        ACTIVE = "active"
        # Reached by someone they have not talked to yet; reads, cannot write
        # until they accept.
        REQUEST = "request"
        LEFT = "left"

    conversation = models.ForeignKey(
        ParleyConversation, on_delete=models.CASCADE, related_name="members"
    )
    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="parley_memberships"
    )
    state = models.CharField(max_length=10, choices=State.choices)
    is_admin = models.BooleanField(default=False)
    joined_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "parley_conversation_member"
        constraints = (
            models.UniqueConstraint(
                fields=("conversation", "user"),
                name="parley_conversation_member_unique_user",
            ),
        )

    def __str__(self) -> str:
        return f"{self.user_id} is {self.state} in conversation {self.conversation_id}"


class ParleyBlock(models.Model):
    """No direct conversation between the two, and neither adds the other to a group."""

    blocker = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="parley_blocks"
    )
    blocked = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="parley_blocked_by"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "parley_block"
        constraints = (
            models.UniqueConstraint(
                fields=("blocker", "blocked"), name="parley_block_unique_pair"
            ),
        )

    def __str__(self) -> str:
        return f"{self.blocker_id} blocks {self.blocked_id}"


class ParleyMentionMail(models.Model):
    """Whether chat mentions reach someone by email, and when the last one did.

    No row is the default: on, never sent.
    """

    user = models.OneToOneField(
        User, on_delete=models.CASCADE, primary_key=True, related_name="+"
    )
    enabled = models.BooleanField(default=True)
    last_sent_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "parley_mention_mail"

    def __str__(self) -> str:
        return f"mention mail for {self.user_id}: {'on' if self.enabled else 'off'}"


class EventBan(models.Model):
    event = models.ForeignKey("Event", on_delete=models.CASCADE, related_name="bans")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="event_bans")
    reason = models.CharField(max_length=REASON_MAX_LENGTH, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "event_ban"
        constraints = (
            models.UniqueConstraint(
                fields=("event", "user"), name="event_ban_unique_event_user"
            ),
        )

    def __str__(self) -> str:
        return f"{self.user_id} banned from event {self.event_id}"


def _choices(values: Iterable[StrEnum]) -> list[tuple[str, str]]:
    return [
        (value.value, value.name.replace("_", " ").capitalize()) for value in values
    ]


MODERATION_STATUS_CHOICES = _choices(ModerationStatus)
MODERATION_DECISION_CHOICES = _choices(ModerationDecision)
MODERATION_GROUND_CHOICES = _choices(ModerationGround)


class ModerationCase(models.Model):
    """One matter staff handle. Mail about it carries its reference."""

    status = models.CharField(
        max_length=10, choices=_choices(CaseStatus), default=CaseStatus.OPEN
    )
    assignee = models.ForeignKey(
        User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    decided_by = models.ForeignKey(
        User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    # Staff talk about the case here; opened the first time someone needs it.
    thread = models.OneToOneField(
        ParleyConversation,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="moderation_case",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "moderation_case"
        indexes = (
            models.Index(fields=("status", "-created_at"), name="case_status_idx"),
        )

    def __str__(self) -> str:
        return case_reference(self.pk)


class ContentNotice(models.Model):
    """A notice of illegal content, from anyone (DSA Art. 16)."""

    case = models.ForeignKey(
        ModerationCase,
        on_delete=models.SET_NULL,
        related_name="notices",
        null=True,
        blank=True,
    )
    url = models.CharField(max_length=NOTICE_URL_MAX_LENGTH)
    category = models.CharField(max_length=32, choices=_choices(NoticeCategory))
    explanation = models.TextField(max_length=NOTICE_EXPLANATION_MAX_LENGTH)
    reporter_name = models.CharField(
        max_length=NOTICE_NAME_MAX_LENGTH, blank=True, default=""
    )
    reporter_email = models.EmailField(blank=True, default="")
    reporter = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        related_name="content_notices",
        null=True,
        blank=True,
    )
    sphere = models.ForeignKey(
        "Sphere",
        on_delete=models.SET_NULL,
        related_name="content_notices",
        null=True,
        blank=True,
    )
    language = models.CharField(max_length=10, blank=True, default="")
    status = models.CharField(
        max_length=16,
        choices=MODERATION_STATUS_CHOICES,
        default=ModerationStatus.OPEN.value,
    )
    decision = models.CharField(
        max_length=32, choices=MODERATION_DECISION_CHOICES, blank=True, default=""
    )
    ground = models.CharField(
        max_length=32, choices=MODERATION_GROUND_CHOICES, blank=True, default=""
    )
    legal_provision = models.CharField(
        max_length=LEGAL_PROVISION_MAX_LENGTH, blank=True, default=""
    )
    suspended_until = models.DateField(null=True, blank=True)
    decision_text = models.TextField(blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "content_notice"

    def __str__(self) -> str:
        return f"Notice {self.pk}: {self.url}"


class StatementOfReasons(models.Model):
    """What was decided against a person, and why, as they were told (Art. 17)."""

    case = models.ForeignKey(
        ModerationCase,
        on_delete=models.SET_NULL,
        related_name="statements",
        null=True,
        blank=True,
    )
    user = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        related_name="statements_of_reasons",
        null=True,
        blank=True,
    )
    decision = models.CharField(max_length=32, choices=MODERATION_DECISION_CHOICES)
    ground = models.CharField(max_length=32, choices=MODERATION_GROUND_CHOICES)
    legal_provision = models.CharField(
        max_length=LEGAL_PROVISION_MAX_LENGTH, blank=True, default=""
    )
    suspended_until = models.DateField(null=True, blank=True)
    facts = models.TextField()
    from_report = models.BooleanField()
    automated = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "statement_of_reasons"
        verbose_name_plural = "statements of reasons"

    def __str__(self) -> str:
        return f"Statement {self.pk} to user {self.user_id}"


class ParleyReport(models.Model):
    # A sphere's room, or a conversation: exactly one of the two.
    sphere = models.ForeignKey(
        "Sphere",
        on_delete=models.CASCADE,
        related_name="parley_reports",
        null=True,
        blank=True,
    )
    conversation = models.ForeignKey(
        "ParleyConversation",
        on_delete=models.CASCADE,
        related_name="reports",
        null=True,
        blank=True,
    )
    reporter = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="parley_reports"
    )
    room_id = models.CharField(max_length=64)
    message_id = models.PositiveBigIntegerField()
    reason = models.CharField(max_length=REASON_MAX_LENGTH, blank=True, default="")
    # The message as its room kept it when reported: the room is the only
    # other place it lives, and staff cannot read it there.
    reported_user = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        related_name="parley_reports_against",
        null=True,
        blank=True,
    )
    author_name = models.CharField(max_length=255, blank=True, default="")
    body = models.TextField(blank=True, default="")
    written_at = models.DateTimeField(null=True, blank=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField(null=True, blank=True)
    case = models.ForeignKey(
        "ModerationCase",
        on_delete=models.SET_NULL,
        related_name="chat_reports",
        null=True,
        blank=True,
    )
    status = models.CharField(
        max_length=16,
        choices=MODERATION_STATUS_CHOICES,
        default=ModerationStatus.OPEN.value,
    )
    decision = models.CharField(
        max_length=32, choices=MODERATION_DECISION_CHOICES, blank=True, default=""
    )
    ground = models.CharField(
        max_length=32, choices=MODERATION_GROUND_CHOICES, blank=True, default=""
    )
    legal_provision = models.CharField(
        max_length=LEGAL_PROVISION_MAX_LENGTH, blank=True, default=""
    )
    suspended_until = models.DateField(null=True, blank=True)
    decision_text = models.TextField(blank=True, default="")

    class Meta:
        db_table = "parley_report"
        constraints = (
            models.UniqueConstraint(
                fields=("reporter", "room_id", "message_id"),
                name="parley_report_unique_reporter_message",
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(sphere__isnull=False, conversation__isnull=True)
                    | models.Q(sphere__isnull=True, conversation__isnull=False)
                ),
                name="parley_report_sphere_or_conversation",
            ),
        )

    def __str__(self) -> str:
        return f"Parley report {self.pk} for {self.room_id}:{self.message_id}"


class Party(models.Model):
    # A group that plays and enrolls together. See RFC 0001.
    name = models.CharField(max_length=255, blank=True, default="")
    leader = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="led_parties"
    )
    created_at = models.DateTimeField(auto_now_add=True)
    invite_token = models.CharField(
        max_length=64, default=token_urlsafe, db_index=True, unique=True
    )

    class Meta:
        db_table = "party"

    def __str__(self) -> str:
        return f"{self.name or 'party'} (#{self.pk})"


class PartyMembership(models.Model):
    party = models.ForeignKey(
        Party, on_delete=models.CASCADE, related_name="memberships"
    )
    member = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="party_memberships"
    )
    consent_mode = models.CharField(
        max_length=32,
        choices=[(c.value, c.name) for c in PartyConsentMode],
        default=PartyConsentMode.ACCEPT_INVITES,
    )
    status = models.CharField(
        max_length=32,
        choices=[(s.value, s.name) for s in PartyMembershipStatus],
        default=PartyMembershipStatus.ACTIVE,
    )

    class Meta:
        db_table = "party_membership"
        constraints = (
            models.UniqueConstraint(
                fields=("party", "member"), name="party_membership_unique"
            ),
        )

    def __str__(self) -> str:
        return f"{self.member_id} in party {self.party_id}"


def tag_search_key(name: str) -> str:
    return unidecode(name).lower()


class TagCategory(models.Model):
    name = models.CharField(max_length=TAG_NAME_MAX_LENGTH)
    slug = models.SlugField(max_length=TAG_SLUG_MAX_LENGTH, unique=True)

    class Meta:
        db_table = "tag_category"
        ordering: ClassVar = ["name"]
        verbose_name_plural = "tag categories"

    def __str__(self) -> str:
        return self.name


class Tag(models.Model):
    category = models.ForeignKey(
        TagCategory, on_delete=models.PROTECT, related_name="tags"
    )
    parent = models.ForeignKey(
        "self", on_delete=models.PROTECT, null=True, blank=True, related_name="children"
    )
    name = models.CharField(max_length=TAG_NAME_MAX_LENGTH)
    slug = models.SlugField(max_length=TAG_SLUG_MAX_LENGTH)
    # tag_search_key(name): a plain `contains` finds "Mörk Borg" from "mork" on
    # SQLite as well as Postgres. TextField: transliteration outgrows the name
    # ("北" → "Bei ").
    search_key = models.TextField(editable=False, db_index=True)

    class Meta:
        db_table = "tag"
        ordering: ClassVar = ["name"]
        constraints = (
            models.UniqueConstraint(
                fields=("category", "slug"), name="tag_has_unique_slug_per_category"
            ),
        )

    def __str__(self) -> str:
        return (
            f"{self.parent}{TAG_PATH_SEPARATOR}{self.name}"
            if self.parent
            else self.name
        )

    def clean(self) -> None:
        # The admin's only path to save; the repository sets search_key itself.
        super().clean()
        self.search_key = tag_search_key(self.name)
        if self.pk and self.children.exclude(category_id=self.category_id).exists():
            raise ValidationError(_("A tag with children cannot change its category."))
        if self.parent is None:
            return
        if self.parent.category_id != self.category_id:
            raise ValidationError(_("A tag must belong to its parent's category."))
        ancestor: Tag | None = self.parent
        while ancestor is not None:
            if ancestor.pk == self.pk:
                raise ValidationError(_("A tag cannot be its own ancestor."))
            ancestor = ancestor.parent


class Listing(models.Model):
    sphere = models.ForeignKey(
        "Sphere", on_delete=models.CASCADE, related_name="listings"
    )
    author = models.ForeignKey(User, on_delete=models.CASCADE, related_name="listings")
    seeking = models.CharField(
        max_length=16, choices=[(s.value, s.name) for s in ListingSeeking]
    )
    title = models.CharField(max_length=LISTING_TITLE_MAX_LENGTH)
    what = models.CharField(max_length=LISTING_TEXT_MAX_LENGTH)
    description = models.TextField(blank=True, default="")
    picked_tags = models.ManyToManyField(Tag, related_name="+", blank=True)
    seats = models.PositiveSmallIntegerField(null=True, blank=True)
    medium = models.CharField(max_length=LISTING_TEXT_MAX_LENGTH, blank=True)
    place = models.CharField(max_length=LISTING_TEXT_MAX_LENGTH, blank=True)
    starts_at = models.DateTimeField(null=True, blank=True)
    when_text = models.CharField(max_length=LISTING_TEXT_MAX_LENGTH, blank=True)
    contact = models.CharField(
        max_length=16, choices=[(c.value, c.name) for c in ListingContact]
    )
    status = models.CharField(
        max_length=16,
        choices=[(s.value, s.name) for s in ListingStatus],
        default=ListingStatus.DRAFT,
    )
    opened_at = models.DateTimeField(null=True, blank=True)
    party = models.ForeignKey(
        Party, on_delete=models.SET_NULL, null=True, blank=True, related_name="listings"
    )
    header_image = models.ImageField(upload_to=unique_upload_to, blank=True)
    header_image_original_name = models.CharField(
        max_length=ORIGINAL_FILENAME_MAX_LENGTH, blank=True, default=""
    )
    creation_time = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "listing"
        indexes: ClassVar = [
            models.Index(
                fields=["sphere", "status", "opened_at"], name="listing_board_idx"
            )
        ]
        constraints = (
            models.CheckConstraint(
                condition=Q(starts_at__isnull=False) | ~Q(when_text=""),
                name="listing_has_when",
            ),
            models.CheckConstraint(
                condition=Q(status=ListingStatus.DRAFT) | Q(opened_at__isnull=False),
                name="listing_published_has_opened_at",
            ),
        )

    def __str__(self) -> str:
        return self.title

    @property
    def header_image_url(self) -> str:
        return self.header_image.url if self.header_image else ""


class ListingResponse(models.Model):
    listing = models.ForeignKey(
        Listing, on_delete=models.CASCADE, related_name="responses"
    )
    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="listing_responses"
    )
    message = models.TextField(blank=True, default="")
    contact = models.CharField(
        max_length=16, choices=[(c.value, c.name) for c in ListingContact]
    )
    status = models.CharField(
        max_length=16,
        choices=[(s.value, s.name) for s in ListingResponseStatus],
        default=ListingResponseStatus.WAITING,
    )
    decline_message = models.TextField(blank=True, default="")
    party = models.ForeignKey(
        Party,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="listing_responses",
    )
    creation_time = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "listing_response"
        constraints = (
            models.UniqueConstraint(
                fields=("listing", "user"), name="listing_response_unique_user"
            ),
        )

    def __str__(self) -> str:
        return f"{self.user_id} responded to listing {self.listing_id}"


class SessionBookmark(models.Model):
    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="session_bookmarks"
    )
    session = models.ForeignKey(
        "Session", on_delete=models.CASCADE, related_name="bookmarks"
    )
    creation_time = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "session_bookmark"
        constraints = (
            models.UniqueConstraint(
                fields=("user", "session"), name="session_bookmark_unique_user_session"
            ),
        )

    def __str__(self) -> str:
        return f"{self.user_id} bookmarked session {self.session_id}"


def suggested_spheres() -> Q:
    # The root sphere is the suggesting page's own home, never a suggestion.
    return Q(visibility=SphereVisibility.PUBLIC) & ~Q(site_id=settings.SITE_ID)


class Sphere(models.Model):
    """Big group for whole provinces, topics, organizations or big events."""

    name = models.CharField(max_length=255)
    site = models.OneToOneField(Site, on_delete=models.PROTECT, related_name="sphere")
    managers = models.ManyToManyField(User, through="SphereMembership")
    # Branding fallback — used on printables when an event has no logo of its own
    logo = models.FileField(upload_to=unique_upload_to, blank=True)
    logo_original_name = models.CharField(
        max_length=ORIGINAL_FILENAME_MAX_LENGTH, blank=True, default=""
    )
    allow_facilitator_session_edit = models.BooleanField(default=True)
    # Whether a scheduled session needs a space: conventions place every one
    # in a room, a meetup may only need the time. Events may override it. Off
    # by default: a session can be accepted before its venue is known.
    require_session_space = models.BooleanField(default=False)
    parley_enabled = models.BooleanField(default=True)
    # Whether the sphere's managers have a room of their own, and whether its
    # events have a chat unless an event says otherwise.
    parley_organizers_enabled = models.BooleanField(default=True)
    parley_events_enabled = models.BooleanField(default=False)
    event_cover_buttons_at_bottom = models.BooleanField(default=False)
    visibility = models.CharField(
        max_length=20,
        choices=[(v.value, v.name.title()) for v in SphereVisibility],
        default=SphereVisibility.PUBLIC,
    )
    encounters_policy = models.CharField(
        max_length=20,
        choices=[(p.value, p.name.title()) for p in EncountersPolicy],
        default=EncountersPolicy.NONE,
    )

    class Meta:
        db_table = "sphere"

    def __str__(self) -> str:
        return self.name

    @property
    def logo_url(self) -> str:
        return self.logo.url if self.logo else ""


class SphereSubscription(models.Model):
    """A player asking to hear when a sphere announces something.

    Distinct from `SphereMembership`, which grants panel rights: subscribing
    is a reader's choice and carries no access at all.
    """

    sphere = models.ForeignKey(
        Sphere, on_delete=models.CASCADE, related_name="subscriptions"
    )
    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="sphere_subscriptions"
    )
    creation_time = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "sphere_subscription"
        constraints = (
            models.UniqueConstraint(
                fields=("sphere", "user"), name="sphere_subscription_unique_user"
            ),
        )

    def __str__(self) -> str:
        return f"{self.user_id} subscribes to sphere {self.sphere_id}"


class SphereMembership(models.Model):
    sphere = models.ForeignKey(Sphere, on_delete=models.CASCADE)
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    role = models.CharField(
        max_length=20,
        choices=[(r.value, r.name.title()) for r in SphereRole],
        default=SphereRole.MANAGER,
    )

    class Meta:
        # This is the table Django auto-created for `Sphere.managers` before
        # roles existed, adopted as-is: same name, and `unique_together`
        # rather than a UniqueConstraint because that is the index already
        # sitting on it. The switch to an explicit through model is then a
        # single ADD COLUMN.
        db_table = "sphere_managers"
        unique_together = (("sphere", "user"),)

    def __str__(self) -> str:
        return f"{self.user_id} is {self.role} of sphere {self.sphere_id}"


class SphereInvitation(models.Model):
    """A single-use link that adds whoever accepts it to a sphere's team.

    Open while unaccepted and unexpired; revoking an open one deletes it.
    An accepted row stays, recording who joined through whose link.
    """

    sphere = models.ForeignKey(
        Sphere, on_delete=models.CASCADE, related_name="invitations"
    )
    role = models.CharField(
        max_length=20, choices=[(r.value, r.name.title()) for r in SphereRole]
    )
    # sha256 of the link's token; the token itself is never stored.
    token_hash = models.CharField(max_length=64, unique=True)
    # Who the manager meant it for ("Kasia, programme"), so open links can be
    # told apart. Shown in the panel only, never to whoever holds the link.
    note = models.CharField(
        max_length=INVITATION_NOTE_MAX_LENGTH, blank=True, default=""
    )
    created_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, related_name="+"
    )
    creation_time = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField()
    accepted_by = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    accepted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "sphere_invitation"

    def __str__(self) -> str:
        return f"{self.role} invitation to sphere {self.sphere_id}"


class Guild(models.Model):
    # The association, club or studio a programme creator belongs to — its mark
    # rides along on every card they present. Sphere-scoped: the same real-world
    # guild running programme at two conventions is two rows, so each sphere's
    # managers own their own roster and artwork.
    sphere = models.ForeignKey(Sphere, on_delete=models.CASCADE, related_name="guilds")
    name = models.CharField(max_length=255)
    slug = models.SlugField()
    # FileField, not ImageField: the mark is usually an SVG, which Pillow (and
    # therefore ImageField's clean) rejects. validate_uploaded_logo covers it.
    logo = models.FileField(upload_to=unique_upload_to, blank=True)
    logo_original_name = models.CharField(
        max_length=ORIGINAL_FILENAME_MAX_LENGTH, blank=True, default=""
    )
    members: models.ManyToManyField[User, GuildMembership] = models.ManyToManyField(
        User, through="GuildMembership", related_name="guilds"
    )
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "guild"
        ordering: ClassVar = ["name"]
        constraints = (
            models.UniqueConstraint(
                fields=("sphere", "slug"), name="guild_unique_slug_per_sphere"
            ),
        )

    def __str__(self) -> str:
        return self.name

    @property
    def logo_url(self) -> str:
        return self.logo.url if self.logo else ""


class GuildMembership(models.Model):
    # `sphere` is denormalised off `guild` so one presenter cannot end up in two
    # guilds of the same sphere: the card shows a single mark, and a database
    # constraint is the only way to keep that true under concurrent assignment.
    # Django cannot express UniqueConstraint over a join, so the column has to
    # exist for that constraint to exist.
    # The cost is that `sphere_id` and `guild.sphere_id` can disagree, which no
    # constraint here forbids — a composite FK to `guild(sphere_id, id)` would,
    # but SQLite cannot ALTER-ADD a foreign key, so it would be Postgres-only
    # and unenforced in tests. GuildRepository.assign_member is the sole writer
    # and guards the pair; every sphere-scoped read filters on both columns so a
    # mismatched row cannot surface a foreign guild even if one appears.
    sphere = models.ForeignKey(
        Sphere, on_delete=models.CASCADE, related_name="guild_memberships"
    )
    guild = models.ForeignKey(
        Guild, on_delete=models.CASCADE, related_name="memberships"
    )
    member = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="guild_memberships"
    )
    creation_time = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "guild_membership"
        constraints = (
            models.UniqueConstraint(
                fields=("sphere", "member"), name="guild_membership_unique_per_sphere"
            ),
        )

    def __str__(self) -> str:
        return f"{self.member_id} in guild {self.guild_id}"


class Event(SoftDeleteModel):
    sphere = models.ForeignKey(Sphere, on_delete=models.CASCADE, related_name="events")
    name = models.CharField(max_length=255)
    slug = models.SlugField()
    description = models.TextField(default="", blank=True)
    address = models.CharField(max_length=255, blank=True, default="")
    cover_image = models.ImageField(upload_to=unique_upload_to, blank=True)
    cover_image_original_name = models.CharField(
        max_length=ORIGINAL_FILENAME_MAX_LENGTH, blank=True, default=""
    )
    # Branding — shown on printables (the public /print page)
    logo = models.FileField(upload_to=unique_upload_to, blank=True)
    logo_original_name = models.CharField(
        max_length=ORIGINAL_FILENAME_MAX_LENGTH, blank=True, default=""
    )
    start_time = models.DateTimeField()
    end_time = models.DateTimeField()
    publication_time = models.DateTimeField(blank=True, null=True)
    visibility = models.CharField(
        max_length=20,
        choices=[(v.value, v.name.title()) for v in EventVisibility],
        default=EventVisibility.PUBLIC,
    )
    proposal_start_time = models.DateTimeField(blank=True, null=True)
    proposal_end_time = models.DateTimeField(blank=True, null=True)
    # Printables reminder: when an organizer first opened a print-ready page, and
    # when the "print your materials" reminder email went out. Both drive the
    # pre-event reminder sweep — organizers who already printed are skipped.
    printables_last_printed_at = models.DateTimeField(blank=True, null=True)
    printables_reminder_sent_at = models.DateTimeField(blank=True, null=True)
    # When the sphere's subscribers were told this event exists. Set once, by
    # the announcement sweep, so a republished event never notifies twice.
    subscribers_announced_at = models.DateTimeField(blank=True, null=True)
    allow_facilitator_session_edit = models.BooleanField(
        null=True, blank=True, default=None
    )
    require_session_space = models.BooleanField(null=True, blank=True, default=None)
    use_session_cover_placeholders = models.BooleanField(default=False)
    # Label for the enrolled-people count on the public event page: off →
    # "Players" (gaming events), on → "Participants" (general events).
    use_participants_label = models.BooleanField(default=False)
    # When on, newly scheduled program items are confirmed immediately;
    # off by default, so placing an item never stands in for the
    # facilitator confirming it.
    auto_confirm_sessions = models.BooleanField(default=False)
    # The event's chat, for everyone taking part. None follows the sphere's
    # parley_events_enabled, like allow_facilitator_session_edit.
    parley_enabled = models.BooleanField(null=True, blank=True, default=None)

    class Meta:
        db_table = "event"
        constraints = (
            models.UniqueConstraint(
                fields=("sphere", "slug"), name="event_has_unique_slug_and_sphere"
            ),
            models.CheckConstraint(
                condition=Q(
                    publication_time__isnull=True,
                    start_time__isnull=True,
                    end_time__isnull=True,
                )
                | Q(
                    publication_time__lte=F("start_time"), start_time__lt=F("end_time")
                ),
                name="event_date_times",
            ),
        )

    def __str__(self) -> str:
        return self.name

    @property
    def address_inline(self) -> str:
        """The address as one comma-joined line, for map and calendar links."""
        return ", ".join(
            line.strip() for line in self.address.splitlines() if line.strip()
        )

    @property
    def cover_image_url(self) -> str:
        return self.cover_image.url if self.cover_image else ""

    @property
    def logo_url(self) -> str:
        return self.logo.url if self.logo else ""

    def get_active_enrollment_configs(self) -> list[EnrollmentConfig]:
        return open_windows(self.enrollment_configs.all(), now=datetime.now(tz=UTC))

    def get_eligible_enrollment_configs(
        self, session: Session
    ) -> list[EnrollmentConfig]:
        return [
            config
            for config in self.get_active_enrollment_configs()
            if config.is_session_eligible(session)
        ]


class EventDeletionApproval(models.Model):
    """One sphere manager's yes to deleting an event; enough of them delete it."""

    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="deletion_approvals"
    )
    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="event_deletion_approvals"
    )
    creation_time = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "event_deletion_approval"
        constraints = (
            models.UniqueConstraint(
                fields=("event", "user"), name="event_deletion_approval_unique_user"
            ),
        )

    def __str__(self) -> str:
        return f"{self.user_id} approves deleting event {self.event_id}"


class EventProposalSettings(models.Model):
    event = models.OneToOneField(
        Event, on_delete=models.CASCADE, related_name="proposal_settings"
    )
    description = models.TextField(default="", blank=True)
    allow_anonymous_proposals = models.BooleanField(default=False)

    class Meta:
        db_table = "event_proposal_settings"

    def __str__(self) -> str:
        return f"Proposal settings for {self.event}"


class EnrollmentConfig(models.Model):
    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="enrollment_configs"
    )
    start_time = models.DateTimeField()
    end_time = models.DateTimeField()
    percentage_slots = models.PositiveIntegerField(
        default=100,
        help_text="Percentage of total session slots available for enrollment (1-100)",
    )
    limit_to_end_time = models.BooleanField(
        default=False,
        help_text=(
            "Only allow enrollment for sessions starting before this config's end time"
        ),
    )
    banner_text = models.TextField(
        blank=True, help_text="Banner text to display for active enrollments"
    )
    max_waitlist_sessions = models.PositiveIntegerField(
        default=10,
        help_text=(
            "Maximum number of sessions a user can join waitlist for "
            "(0 = waitlist disabled)"
        ),
    )
    restrict_to_configured_users = models.BooleanField(
        default=False,
        help_text=(
            "Only allow users with explicit UserEnrollmentConfig entries to enroll"
        ),
    )
    allow_anonymous_enrollment = models.BooleanField(
        default=False,
        help_text="Allow anonymous users to enroll without creating accounts",
    )

    class Meta:
        db_table = "enrollment_config"
        constraints = (
            models.CheckConstraint(
                condition=Q(start_time__lt=F("end_time")),
                name="enrollment_config_date_times",
            ),
            models.CheckConstraint(
                condition=Q(percentage_slots__gte=1, percentage_slots__lte=100),
                name="enrollment_config_percentage_range",
            ),
        )

    def __str__(self) -> str:
        return f"Enrollment config for {self.event.name}"

    def is_session_eligible(self, session: Session) -> bool:
        """Check if session is eligible for enrollment under this config.

        Returns:
            True if session can be enrolled in under this config.
        """
        agenda_item = getattr(session, "agenda_item", None)
        return self.can_seat(
            participants_limit=session.participants_limit,
            start_time=None if agenda_item is None else agenda_item.start_time,
        )

    def can_seat(self, *, participants_limit: int, start_time: datetime | None) -> bool:
        """Answer is_session_eligible from the two facts it reads off a session.

        Returns:
            True if a session with that limit and start can be enrolled in
            under this config.
        """
        # A limit of 0 means the session takes no enrollment at all, so no
        # config can make it eligible. The single gate for that rule.
        if participants_limit == 0:
            return False

        if self.limit_to_end_time:
            return start_time is not None and start_time < self.end_time

        return True


class UserEnrollmentConfig(models.Model):
    enrollment_config = models.ForeignKey(
        EnrollmentConfig, on_delete=models.CASCADE, related_name="user_configs"
    )
    user_email = models.EmailField(
        help_text="Email address of the user this configuration applies to"
    )
    allowed_slots = models.PositiveIntegerField(
        help_text=(
            "Maximum number of users (including companions) that can "
            "be enrolled by this account"
        )
    )
    fetched_from_api = models.BooleanField(
        default=False, help_text="Whether this config was fetched from external API"
    )
    last_check = models.DateTimeField(
        null=True, blank=True, help_text="Last time the membership was checked via API"
    )

    class Meta:
        db_table = "user_enrollment_config"
        constraints = (
            models.UniqueConstraint(
                fields=["enrollment_config", "user_email"],
                name="unique_user_enrollment_config",
            ),
        )

    def __str__(self) -> str:
        return f"{self.user_email}: {self.allowed_slots} people enrollment limit"


class DomainEnrollmentConfig(models.Model):
    enrollment_config = models.ForeignKey(
        EnrollmentConfig, on_delete=models.CASCADE, related_name="domain_configs"
    )
    domain = models.CharField(
        max_length=255, help_text="Domain name (e.g. 'company.com', 'university.edu')"
    )
    allowed_slots_per_user = models.PositiveIntegerField(
        help_text=(
            "Default number of users (including companions) that can be enrolled "
            "by accounts from this domain"
        )
    )

    class Meta:
        db_table = "domain_enrollment_config"
        constraints = (
            models.UniqueConstraint(
                fields=["enrollment_config", "domain"],
                name="unique_domain_enrollment_config",
            ),
        )

    def __str__(self) -> str:
        return (
            f"@{self.domain}: {self.allowed_slots_per_user} people enrollment "
            "limit per account"
        )

    def clean(self) -> None:
        super().clean()
        if self.domain:
            self.domain = self.domain.lower().strip()
            self.domain = self.domain.removeprefix("@")
            if "." not in self.domain:
                raise ValidationError(
                    "Please enter a valid domain (e.g. 'company.com')"
                )


class Space(models.Model):
    """A node in the event's space tree (building → … → bookable room)."""

    # Owner - denormalized event so leaf->event is direct (no deep-chain walk)
    event = models.ForeignKey(Event, on_delete=models.CASCADE, related_name="spaces")
    # Tree - null parent = root node; nodes form the building->...->room hierarchy
    parent = models.ForeignKey(
        "self", on_delete=models.CASCADE, null=True, blank=True, related_name="children"
    )
    name = models.CharField(max_length=255)
    slug = models.SlugField()
    capacity = models.PositiveIntegerField(null=True, blank=True)
    description = models.TextField(blank=True, default="")
    # Free-form metadata: building address, room number, floor, etc. Keeps the
    # description clean of structural location info.
    location = models.CharField(max_length=255, blank=True, default="")
    order = models.PositiveIntegerField(default=0)
    programme_order = models.PositiveIntegerField(default=0)
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "space"
        ordering: ClassVar = ["order", "name"]
        constraints = (
            models.UniqueConstraint(
                fields=("slug", "parent"), name="space_has_unique_slug_and_parent"
            ),
            # SQL treats NULL parents as distinct, so the constraint above can't
            # police roots; a partial unique index enforces root slug uniqueness
            # per event at the DB level (mirrors _validate_root_slug_unique).
            models.UniqueConstraint(
                fields=("event", "slug"),
                condition=models.Q(parent__isnull=True),
                name="space_root_has_unique_slug_per_event",
            ),
        )

    def __str__(self) -> str:
        # "Root > ... > Leaf" path, recursing up via str(parent). ponytail: lazy
        # parent loads (one query per level) — fine for admin/debug __str__.
        return f"{self.parent} > {self.name}" if self.parent else self.name

    def iter_ancestors(self) -> Iterator[Space]:
        if self.parent is not None:
            yield self.parent
            yield from self.parent.iter_ancestors()

    def clean(self) -> None:
        super().clean()
        self._validate_same_event()
        self._validate_acyclic_and_depth()
        self._validate_leaf_parent()
        self._validate_root_slug_unique()

    def _validate_same_event(self) -> None:
        if self.parent is not None and self.parent.event_id != self.event_id:
            raise ValidationError(_("A space must belong to its parent's event."))

    def _validate_acyclic_and_depth(self) -> None:
        # Climb the parent chain. Revisiting self is a cycle; exceeding the max
        # depth (a runaway climb also implies a cycle) is rejected. Lazy
        # iteration stops at the first violation, so a cycle never loops forever.
        seen = {self.pk}
        for depth, ancestor in enumerate(self.iter_ancestors(), start=2):
            if ancestor.pk in seen:
                raise ValidationError(_("A space cannot be its own ancestor."))
            seen.add(ancestor.pk)
            if depth > SPACE_MAX_DEPTH:
                raise ValidationError(
                    _("Spaces can be nested at most %(max)d levels deep.") % {
                        "max": SPACE_MAX_DEPTH
                    }
                )

    def _validate_leaf_parent(self) -> None:
        # Attaching under a parent turns that parent into a branch; a branch
        # cannot also hold a scheduled session.
        if self.parent is not None and self.parent.agenda_items.exists():
            raise ValidationError(SPACE_NO_CHILDREN_REASON)

    def _validate_root_slug_unique(self) -> None:
        # The (slug, parent) DB constraint can't police roots (SQL treats NULL
        # parents as distinct), so root slug uniqueness lives here.
        if self.parent_id is not None:
            return
        clash = (
            Space.objects.filter(
                event_id=self.event_id, parent__isnull=True, slug=self.slug
            )
            .exclude(pk=self.pk)
            .exists()
        )
        if clash:
            raise ValidationError(
                {"slug": _("A root space with this slug already exists.")}
            )


class TimeSlot(models.Model):
    """A window the organizer offers proposers to choose from.

    Its one job is availability: an event that runs fixed programme blocks
    lists them here, and a proposer says which of them they could run in. It
    plays no part in where or when a session is placed; an event without any
    asks in parts of a day instead (SessionAvailability).
    """

    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="time_slots"
    )
    end_time = models.DateTimeField()
    start_time = models.DateTimeField()

    class Meta:
        db_table = "time_slot"
        constraints = (
            models.UniqueConstraint(
                fields=("event", "start_time", "end_time"),
                name="timeslot_has_unique_times_for_event",
            ),
            models.CheckConstraint(
                condition=Q(start_time__lt=F("end_time")), name="timeslot_date_times"
            ),
        )

    def __str__(self) -> str:
        ts_format = "%Y-%m-%d %H:%M"
        start = localtime(self.start_time).strftime(ts_format)
        if self.start_time.date() == self.end_time.date():
            ts_format = "%H:%M"
        end = localtime(self.end_time).strftime(ts_format)
        return f"{start} - {end} ({self.id})"

    def validate_unique(self, exclude: Collection[str] | None = None) -> None:
        super().validate_unique(exclude)
        event_slots = TimeSlot.objects.filter(event=self.event)
        conflicted = event_slots.filter(
            Q(start_time__gt=self.start_time, start_time__lt=self.end_time)
            | Q(end_time__gt=self.start_time, end_time__lt=self.end_time)
            | Q(start_time__lte=self.start_time, end_time__gte=self.end_time)
        ).last()
        if conflicted and conflicted != self:
            raise ValidationError(_("Time slots can't overlap!"))


class Facilitator(SoftDeleteModel):
    """Program creator / session facilitator, decoupled from User accounts."""

    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="facilitators"
    )
    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="facilitator_profiles",
    )
    guild = models.ForeignKey(
        Guild,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="facilitators",
    )
    display_name = models.CharField(max_length=255)
    slug = models.SlugField()
    # Import identity key (hash of the operator-chosen facilitator key columns).
    # Empty for facilitators that weren't imported or predate the key-column
    # setting; those fall back to slug dedup and are stamped on first reimport.
    # Never shown to users.
    ident = models.CharField(max_length=64, default="", blank=True)
    accreditation_type = models.CharField(
        max_length=20,
        choices=[(t.value, t.name.title()) for t in AccreditationType],
        default=AccreditationType.NONE,
    )
    # The organizer who took this facilitator on as their default contact
    # person. Claimed by the organizer themselves and released before anyone
    # else can take over, so it never silently changes hands.
    organizer = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="organized_facilitators",
    )
    # A guild, club or the organizer crew itself — not one person, so several
    # of its program points at the same hour are normal. The timetable skips
    # its facilitator-overlap check for these.
    is_collective = models.BooleanField(default=False)
    # Free-form organizer note, never shown to attendees.
    internal_comment = models.TextField(blank=True, default="")

    class Meta:
        db_table = "facilitator"
        verbose_name = _("Twórca programu")
        verbose_name_plural = _("Twórcy programu")
        # Both uniques count deleted rows too, so a dead facilitator keeps
        # holding its slug and ident. Identity lookups therefore go through
        # `all_objects` — matching a dead row and restoring it beats colliding
        # with a reservation the alive-only manager cannot see.
        constraints = (
            models.UniqueConstraint(
                fields=("event", "slug"), name="facilitator_unique_slug_per_event"
            ),
            models.UniqueConstraint(
                fields=("event", "ident"),
                condition=~Q(ident=""),
                name="facilitator_unique_ident_per_event",
            ),
            models.CheckConstraint(
                condition=Q(guild__isnull=True) | Q(user__isnull=True),
                name="facilitator_guild_only_when_accountless",
            ),
        )

    def __str__(self) -> str:
        return self.display_name


class SessionManager(AliveManager["Session"]):
    # Inherits the alive-only `get_queryset` from AliveManager so conflict
    # checks (and the default `objects` accessor) skip soft-deleted sessions.
    def conflicted_user_ids(self, session: Session, user_ids: list[int]) -> set[int]:
        if not user_ids:
            return set()
        if (agenda_item := getattr(session, "agenda_item", None)) is None:
            return set()
        return set(
            self.get_queryset()
            .filter(
                event_id=session.event_id,
                session_participations__user_id__in=user_ids,
                session_participations__status__in=OCCUPYING_PARTICIPATION_STATUSES,
                agenda_item__start_time__lt=agenda_item.end_time,
                agenda_item__end_time__gt=agenda_item.start_time,
            )
            .exclude(id=session.id)
            .values_list("session_participations__user_id", flat=True)
        )


class EventMap(models.Model):
    """One venue plan (a floor, a building) and the spaces drawn on it.

    A plan can run to more than one picture — a site plan beside its legend —
    so the pictures live in `pages` and are read in their order.
    """

    event = models.ForeignKey(Event, on_delete=models.CASCADE, related_name="maps")
    name = models.CharField(max_length=255)
    # Which spaces the pictures show; a space may appear on several maps (an
    # overview and a floor plan), so this is a relation rather than a column.
    spaces = models.ManyToManyField(Space, related_name="maps", blank=True)
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "event_map"
        ordering: ClassVar = ["pk"]

    def __str__(self) -> str:
        return self.name


class EventMapPage(models.Model):
    """One picture of a map, in the order the plan is read."""

    event_map = models.ForeignKey(
        EventMap, on_delete=models.CASCADE, related_name="pages"
    )
    image = models.ImageField(upload_to=unique_upload_to)
    image_original_name = models.CharField(
        max_length=ORIGINAL_FILENAME_MAX_LENGTH, blank=True, default=""
    )
    order = models.PositiveIntegerField(default=0)

    class Meta:
        db_table = "event_map_page"
        ordering: ClassVar = ["order", "pk"]

    def __str__(self) -> str:
        return f"{self.event_map.name} ({self.order + 1})"

    @property
    def image_url(self) -> str:
        return self.image.url if self.image else ""


class Session(SoftDeleteModel):
    """Session model."""

    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="event_sessions"
    )
    presenter = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="presented_sessions",
    )

    facilitators = models.ManyToManyField(
        Facilitator, blank=True, related_name="sessions"
    )
    facilitator_name = models.CharField(max_length=255)
    contact_email = models.EmailField(default="", blank=True)
    contact_language = models.CharField(max_length=16, blank=True, default="")
    acceptance_mailed_at = models.DateTimeField(null=True, blank=True)
    category = models.ForeignKey(
        "ProposalCategory",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="sessions",
    )
    title = models.CharField(max_length=255)
    slug = models.SlugField()
    # Import idempotency key (hash of the source row's unique-key values).
    # Empty for sessions that weren't imported; never shown to users.
    ident = models.CharField(max_length=64, default="", blank=True)
    description = models.TextField(default="", blank=True)
    # Retained on soft-delete so a restore keeps its cover. Follow-up (#330):
    # purge the stored file during hard garbage-collection of dead sessions.
    cover_image = models.ImageField(upload_to=unique_upload_to, blank=True)
    cover_image_original_name = models.CharField(
        max_length=ORIGINAL_FILENAME_MAX_LENGTH, blank=True, default=""
    )
    duration = models.CharField(
        max_length=20,
        default="",
        blank=True,
        help_text="ISO 8601 duration, e.g. PT1H30M",
    )
    # The event's time slots the facilitator could run this in, where the event
    # lists any; otherwise the answer is in parts of a day (availability).
    time_slots = models.ManyToManyField(TimeSlot, blank=True)
    status = models.CharField(
        max_length=15,
        choices=[(item.value, item.name) for item in SessionStatus],
        default=SessionStatus.PENDING,
    )
    # The facilitator agreed to the placed time and room.
    schedule_confirmed = models.BooleanField(default=False)
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)
    participants_limit = models.PositiveIntegerField()
    min_age = models.PositiveIntegerField(
        default=0, help_text="Minimum age requirement (0 = no restriction)"
    )
    participants: models.ManyToManyField[User, Never] = models.ManyToManyField(
        User, through="SessionParticipation", through_fields=("session", "user")
    )
    tracks: models.ManyToManyField[Track, Never] = models.ManyToManyField(
        "Track", blank=True, related_name="sessions"
    )

    objects: ClassVar = SessionManager()
    all_objects: ClassVar = models.Manager()

    class Meta:
        db_table = "session"
        constraints = (
            models.UniqueConstraint(
                fields=["slug", "event"], name="session_unique_slug_in_event"
            ),
            models.UniqueConstraint(
                fields=["event", "ident"],
                condition=~Q(ident=""),
                name="session_unique_ident_in_event",
            ),
            models.CheckConstraint(
                condition=Q(min_age__gte=0, min_age__lte=80),
                name="session_min_age_range",
            ),
        )

    def __str__(self) -> str:
        return self.title

    @property
    def cover_image_url(self) -> str:
        return self.cover_image.url if self.cover_image else ""


class SessionAvailability(models.Model):
    """A part of a programme day the facilitator could run this session in.

    Availability belongs to the offer, so it lives on the session rather than
    on the event. Where the event lists no time slots it is answered in named
    parts rather than clock times: the proposer knows they are free on Friday
    evening, not that the room opens at 18:30, and there is nothing to
    configure before the question can be asked.
    """

    session = models.ForeignKey(
        Session, on_delete=models.CASCADE, related_name="availability"
    )
    day = models.DateField()
    part = models.CharField(
        max_length=9, choices=[(part.value, part.name) for part in DayPart]
    )

    class Meta:
        db_table = "session_availability"
        ordering: ClassVar = ["day", "part"]
        constraints = (
            models.UniqueConstraint(
                fields=("session", "day", "part"),
                name="session_has_unique_availability",
            ),
        )

    def __str__(self) -> str:
        return f"{self.day.isoformat()} {self.part} ({self.id})"


class AgendaItem(models.Model):
    # None where the event does not require a space (require_session_space).
    space = models.ForeignKey(
        Space,
        on_delete=models.CASCADE,
        related_name="agenda_items",
        null=True,
        blank=True,
    )
    session = models.OneToOneField(
        Session, on_delete=models.CASCADE, related_name="agenda_item"
    )
    start_time = models.DateTimeField()
    end_time = models.DateTimeField()

    class Meta:
        db_table = "agenda_item"
        indexes: ClassVar = [
            models.Index(
                fields=["space_id", "start_time", "end_time"],
                name="agenda_item_space_time_idx",
            )
        ]
        constraints = (
            models.CheckConstraint(
                condition=(
                    Q(start_time__isnull=True)
                    | Q(end_time__isnull=True)
                    | Q(start_time__lt=F("end_time"))
                ),
                name="agenda_item_date_times",
            ),
        )

    def __str__(self) -> str:
        return (
            f"{self.session.title} by {self.session.facilitator_name} "
            f"({self.session.schedule_confirmed})"
        )

    @property
    def schedule_confirmed(self) -> bool:
        # What AgendaItemDTO reads; the session owns the flag.
        return self.session.schedule_confirmed


class ProposalCategory(models.Model):
    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="proposal_categories"
    )
    name = models.CharField(max_length=255)
    slug = models.SlugField()
    description = models.TextField(blank=True, default="")
    start_time = models.DateTimeField(blank=True, null=True)
    end_time = models.DateTimeField(blank=True, null=True)
    max_participants_limit = models.PositiveIntegerField(default=0)
    min_participants_limit = models.PositiveIntegerField(default=0)
    asks_availability = models.BooleanField(
        default=False,
        help_text=(
            "Ask proposers when they could run this. Off by default:"
            " most categories do not need it."
        ),
    )
    durations = models.JSONField(
        default=list
    )  # ISO 8601 durations, e.g. ["PT30M", "PT1H"]
    # Waiting-list promotion behaviour for sessions in this category.
    promotion_mode = models.CharField(
        max_length=15,
        choices=[(item.value, item.name) for item in PromotionMode],
        default=PromotionMode.AUTO,
        help_text=(
            "How a freed seat is filled: AUTO promotes the next waiter straight"
            " to confirmed; OFFER_CLAIM offers the seat for a bounded window."
        ),
    )
    offer_claim_window = models.DurationField(
        default=timedelta(hours=24),
        help_text="How long an offered seat is held before it rolls to the next waiter",
    )

    class Meta:
        db_table = "proposal_category"
        constraints = (
            models.UniqueConstraint(
                fields=("slug", "event"),
                name="proposal_category_has_unique_slug_and_event",
            ),
        )

    def __str__(self) -> str:
        return f"{self.name} ({self.id})"


class SessionParticipation(models.Model):
    session = models.ForeignKey(
        Session, models.CASCADE, related_name="session_participations"
    )
    user = models.ForeignKey(
        User, models.CASCADE, related_name="session_participations"
    )
    # The party this seat was enrolled through; whole-party waitlist promotion
    # groups by it. Nullable: solo enrollments and pre-party rows fall back to
    # slot-owner grouping, and a deleted party must not touch seats.
    party = models.ForeignKey(
        "Party",
        models.SET_NULL,
        null=True,
        blank=True,
        related_name="session_participations",
    )
    # The account that brought an anonymous +N guest; NULL for regular
    # enrollments (people enrolled themselves or via the party flows).
    enrolled_by = models.ForeignKey(
        User, models.SET_NULL, null=True, blank=True, related_name="enrollments_made"
    )
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)
    status = models.CharField(
        max_length=15,
        choices=[(item.value, item.name) for item in SessionParticipationStatus],
    )
    # Offer lifecycle (offer-and-claim mode). An OFFERED seat is held until the
    # offer is claimed or expires; a lapsed offer is terminal (the party is
    # dropped). The claim token makes the claim flow login-free for anonymous
    # waiters.
    offered_at = models.DateTimeField(null=True, blank=True)
    offer_expires_at = models.DateTimeField(null=True, blank=True)
    # A whole party shares one secret token; the index serves the login-free
    # claim lookup. Single-use is enforced by flipping status/claimed_at, not by
    # a uniqueness constraint (so all of a party's rows can carry it). Empty for
    # non-offered participations.
    claim_token = models.CharField(max_length=64, blank=True, default="", db_index=True)
    claimed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        unique_together = (("session", "user"),)
        db_table = "session_participant"

    def __str__(self) -> str:
        return f"{self.user.name} {self.status} on {self.session}"


NOTIFICATION_TITLE_MAX_LENGTH = 255


class Notification(models.Model):
    """In-app notification for a single recipient.

    Persistent, unlike flash messages. Surfaced in the navbar notifications
    dropdown and counted for the unread badge. Small and generic enough for the
    errata broadcast channel to reuse later.
    """

    recipient = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="notifications"
    )
    kind = models.CharField(
        max_length=32, choices=[(item.value, item.name) for item in NotificationKind]
    )
    title = models.CharField(max_length=NOTIFICATION_TITLE_MAX_LENGTH)
    body = models.TextField(blank=True, default="")
    url = models.CharField(max_length=512, blank=True, default="")
    payload = models.JSONField(default=dict, blank=True)
    creation_time = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "notification"
        ordering: ClassVar = ["-creation_time"]
        indexes: ClassVar = [
            # Cheap per-user unread-count query for the navbar badge.
            models.Index(
                fields=["recipient", "read_at"], name="notif_recipient_read_idx"
            )
        ]

    def __str__(self) -> str:
        return f"{self.kind} for {self.recipient.name}"

    @property
    def is_read(self) -> bool:
        return self.read_at is not None


class NotificationSubscription(models.Model):
    """A user following one sphere for announcement delivery.

    Rows are created automatically on a sphere visit and only ever muted, never
    deleted — the muted flag is the user's choice and auto-subscribe must never
    overwrite it.
    """

    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="notification_subscriptions"
    )
    sphere = models.ForeignKey(
        Sphere, on_delete=models.CASCADE, related_name="notification_subscriptions"
    )
    muted = models.BooleanField(default=False)
    source = models.CharField(
        max_length=16, choices=[(item.value, item.name) for item in SubscriptionSource]
    )
    creation_time = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "notification_subscription"
        constraints = (
            models.UniqueConstraint(
                fields=("user", "sphere"), name="notifsub_unique_user_sphere"
            ),
        )
        indexes: ClassVar = [
            # Fanout audience query: unmuted subscribers of one sphere.
            models.Index(fields=["sphere", "muted"], name="notifsub_sphere_muted_idx")
        ]

    def __str__(self) -> str:
        return f"{self.user_id} follows {self.sphere}"


_FIELD_TYPE_LABELS = {
    "text": "Text",
    "select": "Select",
    "checkbox": "Checkbox",
    "discord": "Discord username",
}


def _field_type_choices(kinds: tuple[str, ...]) -> list[tuple[str, str]]:
    return [(kind, _FIELD_TYPE_LABELS[kind]) for kind in kinds]


class PersonalDataField(models.Model):
    """Defines a personal data field for an event."""

    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="personal_data_fields"
    )
    name = models.CharField(max_length=255)
    question = models.CharField(max_length=500)
    slug = models.SlugField()
    field_type = models.CharField(
        max_length=20,
        choices=_field_type_choices(get_args(PersonalFieldType.__value__)),
        default="text",
    )
    is_multiple = models.BooleanField(default=False)
    allow_custom = models.BooleanField(default=False)
    max_length = models.PositiveIntegerField(default=DEFAULT_FIELD_MAX_LENGTH)
    order = models.PositiveIntegerField(default=0)
    help_text = models.TextField(blank=True, default="")
    is_public = models.BooleanField(default=False)
    is_required = models.BooleanField(default=False)

    class Meta:
        db_table = "personal_data_field"
        ordering: ClassVar = ["order", "name"]
        constraints = (
            models.UniqueConstraint(
                fields=("event", "slug"),
                name="personal_data_field_unique_slug_per_event",
            ),
            # A required checkbox forces "yes", so the database refuses the
            # pair however the row gets written.
            models.CheckConstraint(
                condition=~Q(field_type="checkbox", is_required=True),
                name="personal_data_field_checkbox_not_required",
            ),
        )

    def __str__(self) -> str:
        return self.name


class PersonalDataFieldOption(models.Model):
    """An option for a select-type personal data field."""

    field = models.ForeignKey(
        PersonalDataField, on_delete=models.CASCADE, related_name="options"
    )
    label = models.CharField(max_length=255)
    value = models.CharField(max_length=255)
    order = models.PositiveIntegerField(default=0)

    class Meta:
        db_table = "personal_data_field_option"
        ordering: ClassVar = ["order", "label"]

    def __str__(self) -> str:
        return self.label


class PersonalDataFieldValue(models.Model):
    """Stores personal data values for a host within an event."""

    facilitator = models.ForeignKey(
        Facilitator,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="personal_data",
    )
    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="personal_data_field_values"
    )
    field = models.ForeignKey(
        PersonalDataField, on_delete=models.CASCADE, related_name="values"
    )
    value = models.JSONField(default=str)
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "personal_data_field_value"
        constraints = (
            models.UniqueConstraint(
                fields=("facilitator", "event", "field"),
                name="unique_personal_data_per_facilitator_event_field",
                condition=Q(facilitator__isnull=False),
            ),
        )

    def __str__(self) -> str:
        value_preview = str(self.value)[:50]
        return f"{self.field.name}: {value_preview}"


class SessionField(models.Model):
    """Defines a session field for an event (e.g., RPG System, Genre)."""

    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="session_fields"
    )
    name = models.CharField(max_length=255)
    question = models.CharField(max_length=500)
    slug = models.SlugField()
    field_type = models.CharField(
        max_length=20,
        choices=_field_type_choices(get_args(SessionFieldType.__value__)),
        default="text",
    )
    is_multiple = models.BooleanField(default=False)
    allow_custom = models.BooleanField(default=False)
    max_length = models.PositiveIntegerField(default=DEFAULT_FIELD_MAX_LENGTH)
    order = models.PositiveIntegerField(default=0)
    help_text = models.TextField(blank=True, default="")
    icon = models.CharField(max_length=50, blank=True)
    is_public = models.BooleanField(default=False)
    show_on_cards = models.BooleanField(default=True)

    class Meta:
        db_table = "session_field"
        ordering: ClassVar = ["order", "name"]
        constraints = (
            models.UniqueConstraint(
                fields=("event", "slug"), name="session_field_unique_slug_per_event"
            ),
        )

    def __str__(self) -> str:
        return self.name


class SessionFieldOption(models.Model):
    """An option for a select-type session field."""

    field = models.ForeignKey(
        SessionField, on_delete=models.CASCADE, related_name="options"
    )
    label = models.CharField(max_length=255)
    value = models.CharField(max_length=255)
    order = models.PositiveIntegerField(default=0)

    class Meta:
        db_table = "session_field_option"
        ordering: ClassVar = ["order", "label"]

    def __str__(self) -> str:
        return self.label


class SessionFieldRequirement(models.Model):
    """Specifies which session fields are required for a proposal category."""

    category = models.ForeignKey(
        ProposalCategory,
        on_delete=models.CASCADE,
        related_name="session_field_requirements",
    )
    field = models.ForeignKey(
        SessionField, on_delete=models.CASCADE, related_name="category_requirements"
    )
    is_required = models.BooleanField(default=True)
    order = models.PositiveIntegerField(default=0)

    class Meta:
        db_table = "session_field_requirement"
        constraints = (
            models.UniqueConstraint(
                fields=("category", "field"), name="unique_session_field_per_category"
            ),
        )

    def __str__(self) -> str:
        req = "required" if self.is_required else "optional"
        return f"{self.field.name} ({req}) for {self.category.name}"


class SessionFieldValue(models.Model):
    """Stores a session field value for a specific session."""

    session = models.ForeignKey(
        Session, on_delete=models.CASCADE, related_name="field_values"
    )
    field = models.ForeignKey(
        SessionField, on_delete=models.CASCADE, related_name="values"
    )
    value = models.JSONField(default=str)
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "session_field_value"
        constraints = (
            models.UniqueConstraint(
                fields=("session", "field"),
                name="unique_session_field_value_per_session",
            ),
        )

    def __str__(self) -> str:
        value_preview = str(self.value)[:50]
        return f"{self.field.name}: {value_preview}"


class Encounter(models.Model):
    sphere = models.ForeignKey(
        Sphere, on_delete=models.CASCADE, related_name="encounters"
    )
    creator = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="encounters"
    )
    title = models.CharField(max_length=255)
    description = models.TextField(default="", blank=True)
    game = models.CharField(max_length=255, default="", blank=True)
    start_time = models.DateTimeField()
    end_time = models.DateTimeField(blank=True, null=True)
    place = models.CharField(max_length=255, default="", blank=True)
    max_participants = models.PositiveIntegerField(default=0)
    is_public = models.BooleanField(default=False)
    share_code = models.CharField(max_length=6, unique=True)
    header_image = models.ImageField(upload_to=unique_upload_to, blank=True)
    header_image_original_name = models.CharField(
        max_length=ORIGINAL_FILENAME_MAX_LENGTH, blank=True, default=""
    )
    creation_time = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "encounter"
        constraints = (
            models.CheckConstraint(
                condition=Q(end_time__isnull=True) | Q(start_time__lt=F("end_time")),
                name="encounter_start_before_end",
            ),
        )

    def __str__(self) -> str:
        return self.title

    @property
    def header_image_url(self) -> str:
        return self.header_image.url if self.header_image else ""


class EncounterRSVP(models.Model):
    encounter = models.ForeignKey(
        Encounter, on_delete=models.CASCADE, related_name="rsvps"
    )
    user = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="encounter_rsvps"
    )
    creation_time = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "encounter_rsvp"
        constraints = (
            models.UniqueConstraint(
                fields=("encounter", "user"), name="encounter_rsvp_unique_user"
            ),
        )

    def __str__(self) -> str:
        return str(self.user)


_INVITEE_STATUS_LABELS = {
    InviteeStatus.INVITED: _("Invited"),
    InviteeStatus.ACCEPTED: _("Accepted"),
    InviteeStatus.DECLINED: _("Declined"),
    InviteeStatus.REMOVED: _("Removed"),
}


class EncounterInvitee(models.Model):
    # NOTE: kept when the encounter is deleted, keyed to who sent it, so the
    # creator's daily invite limit survives deleting and recreating.
    encounter = models.ForeignKey(
        Encounter, on_delete=models.SET_NULL, null=True, related_name="invitees"
    )
    creator = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="sent_encounter_invites"
    )
    email = models.EmailField()
    status = models.CharField(
        max_length=8,
        choices=[(s.value, _INVITEE_STATUS_LABELS[s]) for s in InviteeStatus],
        default=InviteeStatus.INVITED.value,
    )
    creation_time = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "encounter_invitee"
        constraints = (
            models.UniqueConstraint(
                fields=("encounter", "email"), name="encounter_invitee_unique_email"
            ),
        )

    def __str__(self) -> str:
        return self.email


class EncounterInviteMailing(models.Model):
    """How many calendar messages a creator sent invitees in one save.

    The daily mail budget sums these; the purge drops them once the budget
    window has passed.
    """

    creator = models.ForeignKey(
        User, on_delete=models.CASCADE, related_name="encounter_invite_mailings"
    )
    count = models.PositiveIntegerField()
    creation_time = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "encounter_invite_mailing"
        indexes = (
            models.Index(
                fields=("creator", "creation_time"), name="encounter_mailing_by_creator"
            ),
        )

    def __str__(self) -> str:
        return f"{self.count} by {self.creator_id}"


class Board(models.Model):
    sphere = models.ForeignKey(Sphere, on_delete=models.CASCADE, related_name="boards")
    creator = models.ForeignKey(User, on_delete=models.CASCADE, related_name="boards")
    title = models.CharField(max_length=BOARD_TITLE_MAX_LENGTH)
    share_code = models.CharField(max_length=32, unique=True)
    # Moves on with every link reset; the Worker drops older connections.
    link_version = models.PositiveIntegerField(default=0)
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "board"

    def __str__(self) -> str:
        return self.title


class BoardVisit(models.Model):
    """A signed-in person opened a board, so it is on their list."""

    board = models.ForeignKey(Board, on_delete=models.CASCADE, related_name="visits")
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="+")
    last_opened_at = models.DateTimeField()

    class Meta:
        db_table = "board_visit"
        constraints = (
            models.UniqueConstraint(
                fields=("board", "user"), name="board_visit_unique_user"
            ),
        )

    def __str__(self) -> str:
        return f"{self.user_id} on {self.board_id}"


class EventPanelSettings(models.Model):
    """Organizer-only (backoffice) settings — never surfaced to attendees."""

    event = models.OneToOneField(
        Event, on_delete=models.CASCADE, related_name="panel_settings"
    )
    # The facilitators list's columns, in display order. Each entry is either a
    # built-in key ("name", "linked", "sessions", "accreditation") or
    # "field_<pk>" naming a PersonalDataField. Empty means the default set.
    # The keys double as the list's sort keys, so a column sorts by construction.
    facilitator_columns = models.JSONField(default=list, blank=True)
    # Same idea for the proposals list: built-in keys ("title", "host",
    # "category", "status", "created") or "field_<pk>" naming a SessionField.
    proposal_columns = models.JSONField(default=list, blank=True)

    class Meta:
        db_table = "event_panel_settings"

    def __str__(self) -> str:
        return f"Panel settings for {self.event}"


class Track(models.Model):
    """Thematic track for organizing sessions within an event."""

    event = models.ForeignKey(Event, on_delete=models.CASCADE, related_name="tracks")
    name = models.CharField(max_length=255)
    slug = models.SlugField()
    is_public = models.BooleanField(default=True)
    spaces = models.ManyToManyField(Space, blank=True, related_name="tracks")
    managers = models.ManyToManyField(User, blank=True, related_name="managed_tracks")
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "track"
        ordering: ClassVar = ["name"]
        constraints = (
            models.UniqueConstraint(
                fields=("event", "slug"), name="track_unique_slug_per_event"
            ),
            models.UniqueConstraint(
                Lower("name"), "event", name="track_unique_name_per_event"
            ),
        )

    def __str__(self) -> str:
        return self.name


class ScheduleChangeLog(models.Model):
    """Audit trail for timetable assignment changes."""

    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="schedule_change_logs"
    )
    session = models.ForeignKey(
        Session, on_delete=models.CASCADE, related_name="schedule_change_logs"
    )
    user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    action = models.CharField(
        max_length=16, choices=[(a.value, a.name.title()) for a in ScheduleChangeAction]
    )
    old_space = models.ForeignKey(
        Space,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="old_schedule_change_logs",
    )
    new_space = models.ForeignKey(
        Space,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="new_schedule_change_logs",
    )
    old_start_time = models.DateTimeField(null=True, blank=True)
    old_end_time = models.DateTimeField(null=True, blank=True)
    new_start_time = models.DateTimeField(null=True, blank=True)
    new_end_time = models.DateTimeField(null=True, blank=True)
    creation_time = models.DateTimeField(auto_now_add=True)
    # Moving a session logs the placement it left and the one it landed on;
    # this is the assign row saying which unassign row it replaced. Readers
    # that announce changes need the two as one move, and only the write knows
    # it was one.
    moved_from = models.OneToOneField(
        "self",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="moved_to",
    )
    # Somebody announced this change. Only rows past the event's publication
    # time are ever offered for it; the rest stay blank forever.
    acknowledged_by = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="acknowledged_schedule_change_logs",
    )
    acknowledgement_time = models.DateTimeField(null=True, blank=True)
    # This change is worth announcing before the rest; the errata page floats
    # it to the top. Both rows of a move carry it, so either row read alone
    # still says so.
    important = models.BooleanField(default=False)

    class Meta:
        db_table = "schedule_change_log"
        ordering: ClassVar = ["-creation_time"]

    def __str__(self) -> str:
        return f"{self.action} {self.session} by {self.user}"


class ContentChangeLog(models.Model):
    """Audit trail for session content edits."""

    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="content_change_logs"
    )
    session = models.ForeignKey(
        Session, on_delete=models.CASCADE, related_name="content_change_logs"
    )
    user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    changes = models.JSONField(default=list)
    creation_time = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "content_change_log"
        ordering: ClassVar = ["-creation_time"]

    def __str__(self) -> str:
        return f"edit {self.session} by {self.user}"


class FacilitatorChangeLog(models.Model):
    """Audit trail for facilitator edits (accreditation + personal data)."""

    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="facilitator_change_logs"
    )
    facilitator = models.ForeignKey(
        Facilitator, on_delete=models.CASCADE, related_name="change_logs"
    )
    user = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    changes = models.JSONField(default=list)
    creation_time = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "facilitator_change_log"
        ordering: ClassVar = ["-creation_time"]

    def __str__(self) -> str:
        return f"edit {self.facilitator} by {self.user}"


class Connection(models.Model):
    sphere = models.ForeignKey(
        Sphere, on_delete=models.CASCADE, related_name="connections"
    )
    display_name = models.CharField(max_length=255)
    # Encrypted secret. Write-only at the repo surface — the decrypt
    # path is owned by the import-execution slice.
    secret = models.BinaryField(default=b"")

    class Meta:
        db_table = "connection"
        constraints = (
            models.UniqueConstraint(
                fields=("sphere", "display_name"),
                name="connection_unique_display_name_per_sphere",
            ),
        )
        ordering = ("display_name",)

    def __str__(self) -> str:
        return self.display_name

    @property
    def has_secret(self) -> bool:
        return bool(self.secret)


class Discount(SoftDeleteModel):
    event = models.ForeignKey(Event, on_delete=models.CASCADE, related_name="discounts")
    facilitator = models.ForeignKey(
        Facilitator, on_delete=models.CASCADE, related_name="discounts"
    )
    kind = models.CharField(
        max_length=10, choices=[(k.value, k.name.title()) for k in DiscountKind]
    )
    value = models.DecimalField(max_digits=10, decimal_places=2)
    note = models.CharField(max_length=255, blank=True, default="")
    # Set by the agenda sync. Anything an organizer assigns or edits by hand
    # stays False, and the sync leaves those rows alone for good.
    from_rules = models.BooleanField(default=False)
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "discount"
        ordering = ("-creation_time",)
        constraints = (
            # Partial constraint: only alive (non-soft-deleted) rows count, so a
            # fresh discount can be assigned after a prior one is soft-deleted
            # without colliding with the dead row.
            models.UniqueConstraint(
                fields=("event", "facilitator"),
                condition=Q(deleted_at__isnull=True),
                name="discount_unique_alive_per_event_facilitator",
            ),
        )

    def __str__(self) -> str:
        return f"{self.facilitator} - {self.kind} {self.value}"


class DiscountRule(models.Model):
    """Discount tier the agenda sync applies — first match by `order` wins."""

    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="discount_rules"
    )
    method = models.CharField(
        max_length=20, choices=[(m.value, m.name.title()) for m in DiscountMethod]
    )
    # Lower bound: the rule matches a facilitator whose measured program
    # reaches this many started hours (or program points).
    quantity = models.PositiveIntegerField()
    percent = models.DecimalField(max_digits=5, decimal_places=2)
    order = models.PositiveIntegerField(default=0)

    class Meta:
        db_table = "discount_rule"
        ordering = ("order", "pk")

    def __str__(self) -> str:
        return f"{self.method} >= {self.quantity} -> {self.percent}%"


class Announcement(models.Model):
    sphere = models.ForeignKey(
        Sphere, on_delete=models.CASCADE, related_name="announcements"
    )
    title = models.CharField(max_length=255)
    content = models.TextField()
    is_published = models.BooleanField(default=True)
    # Set exactly once, when the bell fanout claims this announcement; a set
    # value blocks any further fanout, so republishing never re-notifies.
    notified_at = models.DateTimeField(null=True, blank=True)
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "announcement"
        ordering = ("-creation_time",)
        indexes = (
            models.Index(
                fields=["sphere", "is_published"], name="announcement_sphere_pub_idx"
            ),
        )

    def __str__(self) -> str:
        return self.title


class EventIntegration(models.Model):
    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="integrations"
    )
    kind = models.CharField(max_length=32)
    implementation = models.CharField(max_length=128)
    connection = models.ForeignKey(
        Connection, on_delete=models.PROTECT, related_name="event_integrations"
    )
    display_name = models.CharField(max_length=255)
    config_json = models.TextField(default="{}")
    settings_json = models.TextField(default="{}")
    questions_snapshot_json = models.TextField(default="[]")
    # Separate from settings_json so an operator's save cannot clobber the
    # outcome of a run that is still in flight.
    last_run_json = models.TextField(default="{}")

    class Meta:
        db_table = "event_integration"
        constraints = (
            models.UniqueConstraint(
                fields=("event", "kind", "display_name"),
                name="event_integration_unique_display_name",
            ),
        )
        ordering = ("kind", "display_name")

    def __str__(self) -> str:
        return self.display_name


class ImportLogEntry(models.Model):
    integration = models.ForeignKey(
        EventIntegration, on_delete=models.CASCADE, related_name="log_entries"
    )
    row_index = models.IntegerField()
    status = models.CharField(
        max_length=16, choices=[(s.value, s.value) for s in ImportLogStatus]
    )
    reason = models.TextField(blank=True, default="")
    response_json = models.TextField(default="{}")
    title = models.CharField(max_length=255, blank=True, default="")
    display_name = models.CharField(max_length=255, blank=True, default="")
    session = models.ForeignKey(
        Session,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="import_log_entries",
    )
    attempted_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "import_log_entry"
        constraints = (
            models.UniqueConstraint(
                fields=("integration", "row_index"), name="ile_unique_integration_row"
            ),
        )
        indexes = (
            models.Index(
                fields=("integration", "status", "-attempted_at"),
                name="ile_int_status_at_idx",
            ),
            models.Index(fields=("session",), name="ile_session_idx"),
        )
        ordering = ("-attempted_at", "-pk")

    def __str__(self) -> str:
        return f"{self.integration_id}/{self.row_index} {self.status}"


class SpherePlan(models.Model):
    """A sphere's deal with Zagrajmy; no row, or no terms on it, is no deal.

    The money (ticket fee, fixed price) and the Technical Partner help are
    agreed separately: any mix of them is a deal a maintainer can record.
    """

    sphere = models.OneToOneField(Sphere, on_delete=models.CASCADE, related_name="plan")
    technical_partner = models.BooleanField(default=False)
    # Basis points; null: the standard rate.
    ticket_fee_bps = models.PositiveSmallIntegerField(blank=True, null=True)
    # Minor units (grosze) a year; null: no fixed price.
    yearly_price = models.PositiveIntegerField(blank=True, null=True)
    # A maintainer records a deal paid by bank transfer as MANUAL; Stripe
    # webhooks then leave its dates alone.
    source = models.CharField(
        max_length=20,
        choices=[(s.value, s.name.title()) for s in PlanSource],
        default=PlanSource.MANUAL,
    )
    # The deal holds until then; null: until someone ends it.
    paid_until = models.DateTimeField(blank=True, null=True)
    stripe_customer_id = models.CharField(
        max_length=255, blank=True, default="", db_index=True
    )
    stripe_subscription_id = models.CharField(max_length=255, blank=True, default="")
    modification_time = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "sphere_plan"
        constraints = (
            models.CheckConstraint(
                condition=Q(ticket_fee_bps__isnull=True)
                | Q(ticket_fee_bps__lte=STANDARD_TICKET_FEE_BPS),
                name="sphere_plan_fee_at_most_standard",
            ),
        )

    def __str__(self) -> str:
        return f"{self.sphere} plan"


class PayoutAccount(models.Model):
    """The sphere's connected Stripe account, where ticket money lands."""

    sphere = models.OneToOneField(
        Sphere, on_delete=models.CASCADE, related_name="payout_account"
    )
    stripe_account_id = models.CharField(max_length=255, unique=True)
    details_submitted = models.BooleanField(default=False)
    charges_enabled = models.BooleanField(default=False)
    payouts_enabled = models.BooleanField(default=False)
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "payout_account"

    def __str__(self) -> str:
        return self.stripe_account_id


class TicketType(models.Model):
    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="ticket_types"
    )
    name = models.CharField(max_length=TICKET_TYPE_NAME_MAX_LENGTH)
    description = models.TextField(
        max_length=TICKET_TYPE_DESCRIPTION_MAX_LENGTH, blank=True, default=""
    )
    # Minor units (grosze).
    price = models.PositiveIntegerField()
    currency = models.CharField(max_length=3, default=DEFAULT_CURRENCY)
    # Null: no cap of its own.
    quantity = models.PositiveIntegerField(blank=True, null=True)
    sales_start = models.DateTimeField(blank=True, null=True)
    sales_end = models.DateTimeField(blank=True, null=True)
    # Archived, never deleted, once sold: order lines point here.
    is_archived = models.BooleanField(default=False)
    order = models.PositiveIntegerField(default=0)
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "ticket_type"
        ordering = ("order", "pk")
        constraints = (
            models.CheckConstraint(
                condition=Q(price__gte=MIN_TICKET_PRICE, price__lte=MAX_TICKET_PRICE),
                name="ticket_type_price_chargeable",
            ),
            models.CheckConstraint(
                condition=Q(sales_start__isnull=True)
                | Q(sales_end__isnull=True)
                | Q(sales_start__lt=F("sales_end")),
                name="ticket_type_sales_window_ordered",
            ),
        )

    def __str__(self) -> str:
        return self.name


class TicketOrder(models.Model):
    # PROTECT: an event that took money keeps its records; deleting it in the
    # admin fails instead of erasing who paid for what.
    event = models.ForeignKey(
        Event, on_delete=models.PROTECT, related_name="ticket_orders"
    )
    buyer = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="ticket_orders",
    )
    # The order page's address: whoever has it sees the order, until the
    # order is claimed into an account.
    reference = models.CharField(max_length=ORDER_REFERENCE_MAX_LENGTH, unique=True)
    # Empty while a guest is still in Checkout: Stripe asks them for it.
    email = models.EmailField(blank=True, default="")
    # NOTE: a guest's network, keyed, never the address itself; kept only
    # while the order holds seats, to limit how many one network holds.
    guest_client = models.CharField(
        max_length=GUEST_CLIENT_LENGTH, blank=True, default=""
    )
    status = models.CharField(
        max_length=20,
        choices=[(s.value, s.name.title()) for s in OrderStatus],
        default=OrderStatus.PENDING,
    )
    currency = models.CharField(max_length=3)
    total = models.PositiveIntegerField()
    platform_fee = models.PositiveIntegerField()
    # Snapshot: the account the money went to, even if the sphere reconnects.
    stripe_account_id = models.CharField(max_length=255)
    stripe_checkout_session_id = models.CharField(
        max_length=255, blank=True, default=""
    )
    stripe_payment_intent_id = models.CharField(
        max_length=255, blank=True, default="", db_index=True
    )
    hold_until = models.DateTimeField()
    paid_at = models.DateTimeField(blank=True, null=True)
    refunded_at = models.DateTimeField(blank=True, null=True)
    # When a claim confirmation last went to `email` (`CLAIM_MAIL_INTERVAL`).
    claim_mailed_at = models.DateTimeField(blank=True, null=True)
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "ticket_order"
        ordering = ("-creation_time", "-pk")
        indexes = (
            models.Index(fields=("event", "status"), name="ticket_order_event_idx"),
        )
        constraints = (
            models.UniqueConstraint(
                fields=("stripe_checkout_session_id",),
                condition=~Q(stripe_checkout_session_id=""),
                name="ticket_order_unique_checkout_session",
            ),
        )

    def __str__(self) -> str:
        return f"#{self.pk} {self.email} {self.status}"


class TicketOrderLine(models.Model):
    order = models.ForeignKey(
        TicketOrder, on_delete=models.CASCADE, related_name="lines"
    )
    ticket_type = models.ForeignKey(
        TicketType, on_delete=models.PROTECT, related_name="order_lines"
    )
    quantity = models.PositiveSmallIntegerField()
    unit_price = models.PositiveIntegerField()

    class Meta:
        db_table = "ticket_order_line"
        constraints = (
            models.UniqueConstraint(
                fields=("order", "ticket_type"), name="ticket_order_line_unique_type"
            ),
        )

    def __str__(self) -> str:
        return f"{self.quantity} x {self.ticket_type}"


class Ticket(models.Model):
    order = models.ForeignKey(
        TicketOrder, on_delete=models.CASCADE, related_name="tickets"
    )
    ticket_type = models.ForeignKey(
        TicketType, on_delete=models.PROTECT, related_name="tickets"
    )
    holder = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, blank=True, related_name="tickets"
    )
    # Admits its holder while the order is paid; a refund ends that.
    code = models.CharField(max_length=16, unique=True)
    creation_time = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "ticket"
        ordering = ("pk",)

    def __str__(self) -> str:
        return self.code


class CaseEmail(models.Model):
    """A mail to or from the staff address, filed under its case."""

    class Direction(models.TextChoices):
        IN = "in"
        OUT = "out"

    case = models.ForeignKey(
        ModerationCase, on_delete=models.CASCADE, related_name="emails"
    )
    direction = models.CharField(max_length=3, choices=Direction.choices)
    # An inbound mail's Message-ID, or the token an outbound one was sent under.
    message_id = models.CharField(max_length=255, unique=True)
    address = models.EmailField()
    name = models.CharField(max_length=255, blank=True, default="")
    subject = models.CharField(max_length=255, blank=True, default="")
    body = models.TextField(blank=True, default="")
    attachments = models.JSONField(default=list, blank=True)
    sent_by = models.ForeignKey(
        User, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "case_email"
        ordering = ("created_at", "pk")

    def __str__(self) -> str:
        return f"{case_reference(self.case_id)} {self.direction} {self.message_id}"


# SAFETY: these values are written into the Content-Security-Policy header of
# the tool page. A `;` would start a new directive, and browsers drop an IPv6
# literal from a source list.
FRAME_HOST_PATTERN = re.compile(r"[a-zA-Z0-9.-]+(?::\d+)?")


def validate_tool_address(value: str) -> None:
    message = _("Enter an https address with a plain domain name.")
    try:
        address = urlsplit(value)
    except ValueError as error:
        raise ValidationError(message) from error
    if address.scheme != "https" or not FRAME_HOST_PATTERN.fullmatch(address.netloc):
        raise ValidationError(message)


def validate_frame_domains(value: str) -> None:
    if any(not FRAME_HOST_PATTERN.fullmatch(domain) for domain in value.split()):
        raise ValidationError(
            _("Enter domain names only, one per line, like cdn.example.org.")
        )


class ExternalTool(models.Model):
    name = models.CharField(max_length=255)
    slug = models.SlugField(unique=True)
    url = models.URLField(
        verbose_name=_("address"),
        validators=[validate_tool_address],
        help_text=_("The https page that the frame opens."),
    )
    allowed_domains = models.TextField(
        blank=True,
        validators=[validate_frame_domains],
        help_text=_(
            "Other domains the tool moves the frame to, such as its login "
            "page. One per line. The domain of the address is always allowed."
        ),
    )
    is_active = models.BooleanField(
        default=True, help_text=_("An inactive tool is not found on any sphere.")
    )
    creation_time = models.DateTimeField(auto_now_add=True)
    modification_time = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "external_tool"
        ordering: ClassVar = ["name"]

    def __str__(self) -> str:
        return self.name


class CoverDesign(models.Model):
    """How an event's cover was made in the cover designer.

    Kept so a later edition can start from it: `data` is the designer's own
    description (pattern, colors, texts, where its images go), `preview` the
    cover it made, and the images it names are `assets`, by position.
    """

    event = models.ForeignKey(
        Event, on_delete=models.CASCADE, related_name="cover_designs"
    )
    data = models.JSONField()
    preview = models.ImageField(upload_to=unique_upload_to)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "cover_design"
        indexes = (
            models.Index(
                fields=("event", "-created_at"), name="cover_design_event_newest"
            ),
        )

    def __str__(self) -> str:
        return f"cover design {self.pk} of event {self.event_id}"


class CoverDesignAsset(models.Model):
    """An image a cover design uses: its photo background or a logo, scaled down."""

    design = models.ForeignKey(
        CoverDesign, on_delete=models.CASCADE, related_name="assets"
    )
    position = models.PositiveSmallIntegerField()
    image = models.ImageField(upload_to=unique_upload_to)

    class Meta:
        db_table = "cover_design_asset"
        ordering = ("position",)
        constraints = (
            models.UniqueConstraint(
                fields=("design", "position"), name="cover_design_asset_unique_position"
            ),
        )

    def __str__(self) -> str:
        return f"image {self.position} of cover design {self.design_id}"
