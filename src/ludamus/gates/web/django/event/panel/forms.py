from __future__ import annotations

import json
from dataclasses import dataclass, field
from decimal import Decimal
from typing import TYPE_CHECKING, Any, cast

from django import forms
from django.utils.crypto import constant_time_compare, salted_hmac
from django.utils.translation import gettext_lazy as _
from django.utils.translation import pgettext_lazy
from heroicons import IconDoesNotExist
from heroicons.templatetags.heroicons import heroicon_outline
from pydantic import ValidationError

from ludamus.pacts.discounts import DiscountMethod
from ludamus.pacts.integrations import IntegrationImplementationId, IntegrationKind
from ludamus.pacts.session_buckets import BucketColor
from ludamus.pacts.tickets import (
    MAX_TICKET_PRICE,
    MAX_TICKET_QUANTITY,
    MIN_TICKET_PRICE,
    MONEY_DECIMAL_PLACES,
    TICKET_TYPE_DESCRIPTION_MAX_LENGTH,
    TICKET_TYPE_NAME_MAX_LENGTH,
)

if TYPE_CHECKING:
    from collections.abc import Iterable, Mapping, Sequence
    from datetime import datetime

    from django.utils.functional import _StrPromise

    from ludamus.pacts.event import EventDTO
    from ludamus.pacts.integrations import IntegrationImplementation
    from ludamus.pacts.sphere import ConnectionDTO

_DATETIME_LOCAL_FORMAT = "%Y-%m-%dT%H:%M"


def _datetime_local_field(
    label: str | _StrPromise,
    *,
    required: bool = True,
    help_text: str | _StrPromise = "",
) -> forms.DateTimeField:
    return forms.DateTimeField(
        label=label,
        required=required,
        help_text=help_text,
        widget=forms.DateTimeInput(
            attrs={"type": "datetime-local"}, format=_DATETIME_LOCAL_FORMAT
        ),
        input_formats=(_DATETIME_LOCAL_FORMAT,),
    )


def event_create_form(events: Sequence[EventDTO]) -> type[forms.Form]:
    fields: dict[str, forms.Field] = {
        "name": forms.CharField(
            label=pgettext_lazy("place", "Name"),
            max_length=255,
            strip=True,
            error_messages={
                "max_length": _("Event name is too long (max 255 characters)."),
                "required": _("Event name is required."),
            },
        ),
        "slug": forms.SlugField(
            label=_("Slug"),
            max_length=50,
            required=False,
            help_text=_(
                "Part of the event's address. Leave empty to derive it from the name."
            ),
        ),
        "start_time": _datetime_local_field(_("Start time")),
        "end_time": _datetime_local_field(_("End time")),
    }
    if events:
        latest = max(events, key=lambda event: event.start_time)
        fields["based_on"] = forms.TypedChoiceField(
            coerce=int,
            empty_value=None,
            required=False,
            label=_("Based on"),
            choices=[
                ("", _("No event, start empty")),
                *((event.pk, event.name) for event in events),
            ],
            initial=latest.pk,
            help_text=_(
                "Copies its venues, tracks with their managers, session and"
                " personal-data fields, categories, enrollment and discount rules,"
                " and settings. Dates move with the new start, proposal"
                " windows included. Sessions are not copied."
            ),
        )
    return type("EventCreateForm", (forms.Form,), fields)


class EnrollmentWindowForm(forms.Form):
    start_time = forms.DateTimeField(
        label=_("Enrollment opens"),
        widget=forms.DateTimeInput(
            attrs={"type": "datetime-local"}, format=_DATETIME_LOCAL_FORMAT
        ),
        input_formats=(_DATETIME_LOCAL_FORMAT,),
    )
    end_time = forms.DateTimeField(
        label=_("Enrollment closes"),
        widget=forms.DateTimeInput(
            attrs={"type": "datetime-local"}, format=_DATETIME_LOCAL_FORMAT
        ),
        input_formats=(_DATETIME_LOCAL_FORMAT,),
    )
    percentage_slots = forms.IntegerField(
        label=_("Seats available during this window"),
        min_value=1,
        max_value=100,
        initial=100,
        help_text=_("Percentage of each session's capacity available for enrollment."),
    )
    max_waitlist_sessions = forms.IntegerField(
        label=_("Waiting-list limit per person"),
        min_value=0,
        initial=10,
        help_text=_("Use 0 to disable waiting lists during this window."),
    )
    banner_text = forms.CharField(
        label=_("Enrollment notice"),
        required=False,
        widget=forms.Textarea(attrs={"rows": 3}),
        help_text=_("Shown to participants while this enrollment window is active."),
    )
    limit_to_end_time = forms.BooleanField(
        required=False,
        label=_("Apply only to sessions starting before enrollment closes"),
    )
    restrict_to_configured_users = forms.BooleanField(
        required=False,
        label=_("Require explicit enrollment access"),
        help_text=_(
            "Only people allowed by user, domain, or membership settings can enroll."
        ),
    )
    allow_anonymous_enrollment = forms.BooleanField(
        required=False, label=_("Allow enrollment without an account")
    )

    def clean(self) -> None:
        super().clean()
        start_time: datetime | None = self.cleaned_data.get("start_time")
        end_time: datetime | None = self.cleaned_data.get("end_time")
        if start_time and end_time and start_time >= end_time:
            raise forms.ValidationError(_("Enrollment must close after it opens."))


DISCOUNT_METHOD_LABELS = {
    DiscountMethod.STARTED_HOURS: _("Started hours"),
    DiscountMethod.SESSION_COUNT: _("Program points"),
}


class DiscountRuleForm(forms.Form):
    method = forms.ChoiceField(
        choices=[(m.value, DISCOUNT_METHOD_LABELS[m]) for m in DiscountMethod],
        initial=DiscountMethod.STARTED_HOURS,
        widget=forms.RadioSelect,
        label=_("What counts"),
        help_text=_(
            "Started hours round the creator's total scheduled time up:"
            " 1 h 50 min counts as 2."
        ),
    )
    quantity = forms.IntegerField(
        label=_("At least"),
        min_value=1,
        initial=1,
        help_text=_("How many hours or program points the creator has to reach."),
    )
    percent = forms.IntegerField(
        label=_("Discount"),
        min_value=0,
        max_value=100,
        help_text=_("Percentage taken off the ticket price."),
        # Whole tens only: the browser's step check uses min as its base, so
        # min and step must line up or 50 reads as invalid.
        widget=forms.NumberInput(attrs={"inputmode": "numeric", "step": "10"}),
    )
    order = forms.IntegerField(
        label=_("Order"),
        min_value=0,
        initial=0,
        help_text=_("Rules are checked from the lowest number; the first match wins."),
    )


BUCKET_COLOR_LABELS = {
    BucketColor.WARNING: _("Yellow"),
    BucketColor.INFO: _("Beige"),
    BucketColor.DANGER: _("Red"),
    BucketColor.SUCCESS: _("Green"),
    BucketColor.NEUTRAL: _("Grey"),
    BucketColor.PRIMARY: _("Coral"),
}
BUCKET_COLOR_CLASSES = {
    BucketColor.WARNING: "bg-warning-bg text-warning-text",
    BucketColor.INFO: "bg-info-bg text-info-text",
    BucketColor.DANGER: "bg-danger-bg text-danger-text",
    BucketColor.SUCCESS: "bg-success-bg text-success-text",
    BucketColor.NEUTRAL: "bg-bg-tertiary text-foreground-muted",
    BucketColor.PRIMARY: "bg-primary-light text-primary",
}


class SessionBucketForm(forms.Form):
    name = forms.CharField(label=pgettext_lazy("bucket", "Name"), max_length=255)
    icon = forms.CharField(label=_("Icon"), max_length=50, required=False)
    color = forms.ChoiceField(
        choices=[(c.value, BUCKET_COLOR_LABELS[c]) for c in BucketColor],
        initial=BucketColor.NEUTRAL,
        widget=forms.RadioSelect,
        label=_("Colour"),
    )
    order = forms.IntegerField(
        label=_("Order"),
        min_value=0,
        initial=0,
        help_text=_(
            "The bucket with the lowest number receives new proposals. Only"
            " sessions in the bucket with the highest number can go on the"
            " schedule."
        ),
    )

    def clean_icon(self) -> str:
        if name := str(self.cleaned_data["icon"]).strip():
            try:
                heroicon_outline(name)
            except IconDoesNotExist as exc:
                raise forms.ValidationError(
                    _("No icon has this name. Pick a name from heroicons.com.")
                ) from exc
        return name


class MoneyField(forms.DecimalField):
    """Złoty in the form, grosze (minor units) everywhere behind it."""

    def __init__(
        self, *, label: str | _StrPromise, min_minor: int, max_minor: int
    ) -> None:
        super().__init__(
            label=label,
            # scaleb keeps the places, so an error reads "2.00", not "2".
            min_value=Decimal(min_minor).scaleb(-MONEY_DECIMAL_PLACES),
            max_value=Decimal(max_minor).scaleb(-MONEY_DECIMAL_PLACES),
            decimal_places=MONEY_DECIMAL_PLACES,
            widget=forms.NumberInput(attrs={"inputmode": "decimal", "step": "0.01"}),
        )

    def prepare_value(self, value: int | str | None) -> Decimal | str | None:
        # Initial data comes from a DTO in grosze; bound data is what the
        # organizer typed and is shown back as is.
        if isinstance(value, int):
            return Decimal(value).scaleb(-MONEY_DECIMAL_PLACES)
        shown: str | None = super().prepare_value(value)
        return shown

    def clean(self, value: str | None) -> int | None:
        amount: Decimal | None = super().clean(value)
        return None if amount is None else int(amount.scaleb(MONEY_DECIMAL_PLACES))


class TicketTypeForm(forms.Form):
    name = forms.CharField(
        label=pgettext_lazy("ticket type", "Name"),
        max_length=TICKET_TYPE_NAME_MAX_LENGTH,
        help_text=_("What the buyer picks, e.g. “Weekend pass” or “Saturday only”."),
    )
    description = forms.CharField(
        label=_("Description"),
        max_length=TICKET_TYPE_DESCRIPTION_MAX_LENGTH,
        required=False,
        widget=forms.Textarea(attrs={"rows": 3}),
        help_text=_("Optional. What the ticket includes."),
    )
    price = MoneyField(
        label=_("Price (zł)"), min_minor=MIN_TICKET_PRICE, max_minor=MAX_TICKET_PRICE
    )
    quantity = forms.IntegerField(
        label=_("Tickets available"),
        min_value=1,
        max_value=MAX_TICKET_QUANTITY,
        required=False,
        help_text=_("Leave empty to sell without a limit."),
    )
    sales_start = _datetime_local_field(
        _("Sales open"),
        required=False,
        help_text=_("Leave empty to start selling right away."),
    )
    sales_end = _datetime_local_field(
        _("Sales close"),
        required=False,
        help_text=_("Leave empty to sell until the event ends."),
    )

    def clean(self) -> None:
        super().clean()
        start: datetime | None = self.cleaned_data.get("sales_start")
        end: datetime | None = self.cleaned_data.get("sales_end")
        if start is not None and end is not None and start >= end:
            self.add_error("sales_end", _("Sales have to close after they open."))


def integration_signature(connection_id: int, config_json: str) -> str:
    # Canonicalize so cosmetic whitespace changes don't force a re-check.
    canonical = json.dumps(
        json.loads(config_json), sort_keys=True, separators=(",", ":")
    )
    # Keyed with the server SECRET_KEY: only a server-run check can mint a valid
    # token, so a client cannot forge "this passed" without actually checking.
    return salted_hmac(
        "ludamus.chronology.integration-check",
        f"{connection_id}:{canonical}",
        algorithm="sha256",
    ).hexdigest()


@dataclass(frozen=True)
class IntegrationFormContext:
    """Per-event context used by `EventIntegrationForm` on create and edit."""

    taken_display_names_by_kind: dict[IntegrationKind, set[str]] = field(
        default_factory=dict
    )
    locked_kind: IntegrationKind | None = None
    initial_connection_id: int | None = None
    initial_config_json: str | None = None


class EventIntegrationForm(forms.Form):
    """Add / edit form for an event integration of a given kind."""

    display_name = forms.CharField(label=_("Display name"), max_length=255, strip=True)
    implementation = forms.ChoiceField(label=_("Implementation"))
    connection = forms.ChoiceField(label=_("Connection"))
    config_json = forms.CharField(
        label=_("Configuration (JSON)"),
        help_text=_(
            "A JSON object configuring the selected implementation. Run a "
            "successful check before saving."
        ),
        widget=forms.Textarea(attrs={"rows": 12, "spellcheck": "false"}),
        initial="{}",
    )
    last_ok_signature = forms.CharField(required=False, widget=forms.HiddenInput)

    def __init__(
        self,
        *args: Any,
        implementations: Mapping[
            IntegrationImplementationId, IntegrationImplementation
        ],
        connections: Iterable[ConnectionDTO],
        context: IntegrationFormContext | None = None,
        **kwargs: Any,
    ) -> None:
        super().__init__(*args, **kwargs)
        self._context = context or IntegrationFormContext()
        self._implementations: dict[
            IntegrationImplementationId, IntegrationImplementation
        ] = dict(implementations)
        impl_field = cast("forms.ChoiceField", self.fields["implementation"])
        impl_field.choices = self._build_implementation_choices()
        conn_field = cast("forms.ChoiceField", self.fields["connection"])
        conn_field.choices = [(str(c.pk), c.display_name) for c in connections]

    def _build_implementation_choices(self) -> list[tuple[str, str]]:
        kind_order = {kind: index for index, kind in enumerate(IntegrationKind)}
        items = sorted(
            self._implementations.items(),
            key=lambda item: (kind_order[item[1].kind], item[0].value),
        )
        return [
            (impl_id.value, f"{impl.kind.value.capitalize()} — {impl_id.value}")
            for impl_id, impl in items
        ]

    @property
    def resolved_kind(self) -> IntegrationKind | None:
        if self._context.locked_kind is not None:
            return self._context.locked_kind
        identifier = self.cleaned_data.get("implementation")
        if isinstance(identifier, IntegrationImplementationId) and (
            impl := self._implementations.get(identifier)
        ):
            return impl.kind
        return None

    def clean_implementation(self) -> IntegrationImplementationId:
        raw = self.cleaned_data.get("implementation") or ""
        try:
            return IntegrationImplementationId(raw)
        except ValueError as exc:
            raise forms.ValidationError(
                _("Unknown implementation for this kind.")
            ) from exc

    def clean_config_json(self) -> str:
        raw = self.cleaned_data.get("config_json") or "{}"
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise forms.ValidationError(
                _("Not valid JSON: %(error)s") % {"error": str(exc)}
            ) from exc
        if not isinstance(parsed, dict):
            raise forms.ValidationError(_("Configuration must be a JSON object."))
        # Keep the raw text; the implementation's pydantic model parses it.
        return raw

    def clean(self) -> dict[str, object]:
        cleaned = super().clean() or {}
        identifier = cleaned.get("implementation")
        config_json = cleaned.get("config_json")
        if isinstance(identifier, IntegrationImplementationId) and isinstance(
            config_json, str
        ):
            if (impl := self._implementations.get(identifier)) is None:
                self.add_error(
                    "implementation", _("Unknown implementation for this kind.")
                )
            else:
                try:
                    impl.config_model.model_validate_json(config_json)
                except ValidationError as exc:
                    self._attach_pydantic_errors(exc)

        self._enforce_unique_display_name()

        if not self.errors:
            self._enforce_check_signature()
        return cleaned

    def _enforce_unique_display_name(self) -> None:
        display_name = self.cleaned_data.get("display_name")
        if not isinstance(display_name, str):
            return
        if (kind := self.resolved_kind) is None:
            return
        taken = self._context.taken_display_names_by_kind.get(kind, set())
        if display_name in taken:
            self.add_error(
                "display_name",
                _("An integration with this name already exists for this kind."),
            )

    def _attach_pydantic_errors(self, exc: ValidationError) -> None:
        for err in exc.errors():
            path = ".".join(str(p) for p in err.get("loc", ())) or "(root)"
            self.add_error("config_json", f"{path}: {err.get('msg', '')}")

    def _enforce_check_signature(self) -> None:
        connection_id_raw = self.cleaned_data.get("connection")
        config_json = self.cleaned_data.get("config_json")
        if not isinstance(connection_id_raw, str) or not isinstance(config_json, str):
            return
        connection_id = int(connection_id_raw)

        if (
            self._context.initial_connection_id == connection_id
            and self._context.initial_config_json == config_json
        ):
            return

        expected = integration_signature(connection_id, config_json)
        provided_raw = self.cleaned_data.get("last_ok_signature")
        provided = provided_raw.strip() if isinstance(provided_raw, str) else ""
        if not constant_time_compare(provided, expected):
            self.add_error(
                None,
                _(
                    'Run "Check integration" against the current connection '
                    "and configuration before saving."
                ),
            )
