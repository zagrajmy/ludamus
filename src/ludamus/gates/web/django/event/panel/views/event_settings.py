"""Event settings views: general, display, and proposal settings tabs."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, NamedTuple

from django import forms
from django.contrib import messages
from django.shortcuts import redirect
from django.template.response import TemplateResponse
from django.urls import reverse
from django.utils.timezone import localtime
from django.utils.translation import gettext as _
from django.utils.translation import gettext_lazy, pgettext
from django.views.generic.base import View

from ludamus.gates.web.django.event.panel.views.base import EventPanelMixin
from ludamus.gates.web.django.forms import ProposalSettingsForm
from ludamus.gates.web.django.panel import PanelRequest, settings_tab_urls
from ludamus.gates.web.django.request_ids import parse_ids
from ludamus.gates.web.django.settings_forms import (
    EventDeletionConfirmForm,
    EventSettingsForm,
    unreadable_design_error,
)
from ludamus.pacts.cover_designs import CoverDesignInvalidError
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.event import (
    EventDatesInvalidError,
    EventPublicationInvalidError,
    EventSlugConflictError,
    EventUpdateData,
    PublicationChoice,
    PublicationIntent,
)
from ludamus.pacts.ids import EventId
from ludamus.pacts.images import (
    StoredFile,
    parse_uploaded_file,
    resolve_uploaded_file_field,
    stored_file,
)

if TYPE_CHECKING:
    from collections.abc import Sequence

    from django.core.files.uploadedfile import UploadedFile
    from django.http import HttpResponse
    from django.utils.functional import _StrPromise

    from ludamus.pacts.cover_designs import CoverDesignData
    from ludamus.pacts.event import EventDTO
    from ludamus.pacts.event_deletion import EventDeletionBallotDTO
    from ludamus.pacts.event_settings import ProposalSettingsUpdateData
    from ludamus.pacts.images import UploadedFileProtocol


class KeptDesign(NamedTuple):
    """A cover design to keep beside the cover it made."""

    data: CoverDesignData
    preview: UploadedFileProtocol
    assets: Sequence[UploadedFileProtocol]


class _FieldError(NamedTuple):
    """The field a refused save blames, and what to say there."""

    field: str
    message: _StrPromise


_FIELD_ERRORS = {
    EventSlugConflictError: _FieldError(
        "slug", gettext_lazy("An event with this slug already exists.")
    ),
    EventDatesInvalidError: _FieldError(
        "end_time", gettext_lazy("End time must be after start time.")
    ),
    EventPublicationInvalidError: _FieldError(
        "publication_time",
        gettext_lazy("Publication time must not be after start time."),
    ),
}
_REFUSALS = (*_FIELD_ERRORS, CoverDesignInvalidError)


def _refusal(error: Exception) -> tuple[str, str]:
    if isinstance(error, CoverDesignInvalidError):
        return "cover_design", unreadable_design_error()
    refusal = _FIELD_ERRORS[type(error)]
    return refusal.field, str(refusal.message)


def _designs_url(slug: str) -> str:
    return reverse("panel:event-cover-designs", kwargs={"slug": slug})


def _override_to_choice(*, value: bool | None) -> str:
    if value is None:
        return ""
    return "true" if value else "false"


def _choice_to_override(value: str) -> bool | None:
    if value == "true":
        return True
    if value == "false":
        return False
    return None


def _event_update_data(cd: dict[str, Any], slug: str) -> EventUpdateData:
    data: EventUpdateData = {
        "name": cd["name"],
        "slug": slug,
        "description": cd.get("description") or "",
        "address": cd.get("address") or "",
        "start_time": cd["start_time"],
        "end_time": cd["end_time"],
        "allow_facilitator_session_edit": _choice_to_override(
            cd.get("allow_facilitator_session_edit") or ""
        ),
        "require_session_space": _choice_to_override(
            cd.get("require_session_space") or ""
        ),
        "auto_confirm_sessions": bool(cd.get("auto_confirm_sessions")),
        "use_session_cover_placeholders": bool(
            cd.get("use_session_cover_placeholders")
        ),
        "use_participants_label": bool(cd.get("use_participants_label")),
        "parley_enabled": _choice_to_override(cd.get("parley_enabled") or ""),
    }
    if (cover := resolve_uploaded_file_field(cd.get("cover_image"))) is not None:
        data["cover_image"] = cover
    if (logo := resolve_uploaded_file_field(cd.get("logo"))) is not None:
        data["logo"] = logo
    return data


def _stored_images(event: EventDTO) -> dict[str, StoredFile | None]:
    return {
        "cover_image": stored_file(
            event.cover_image_url, event.cover_image_original_name
        ),
        "logo": stored_file(event.logo_url, event.logo_original_name),
    }


def _follow_sphere_choices(
    form: EventSettingsForm, name: str, *, inherited: str, on: str, off: str
) -> None:
    # Null follows the sphere, which the first choice says the value of.
    field = form.fields[name]
    if isinstance(field, forms.ChoiceField):
        field.choices = [
            ("", _("Use sphere default (currently: {})").format(inherited)),
            ("true", on),
            ("false", off),
        ]


class EventSettingsPageView(EventPanelMixin, View):
    """Event settings page view."""

    request: PanelRequest

    def _apply_facilitator_choices(self, form: EventSettingsForm) -> None:
        sphere = self.request.services.sphere_panel.read(
            self.request.context.current_sphere_id
        )
        _follow_sphere_choices(
            form,
            "allow_facilitator_session_edit",
            inherited=(
                _("allowed")
                if sphere.allow_facilitator_session_edit
                else _("disallowed")
            ),
            on=_("Allow"),
            off=_("Disallow"),
        )
        _follow_sphere_choices(
            form,
            "parley_enabled",
            inherited=(
                pgettext("event chat", "on")
                if sphere.parley_events_enabled
                else pgettext("event chat", "off")
            ),
            on=pgettext("event chat", "On"),
            off=pgettext("event chat", "Off"),
        )
        _follow_sphere_choices(
            form,
            "require_session_space",
            inherited=_("required") if sphere.require_session_space else _("optional"),
            on=_("Required"),
            off=_("Optional"),
        )

    def _deletion_ballot(self) -> EventDeletionBallotDTO:
        return self.request.services.event_deletion.read_ballot(
            sphere_id=self.request.context.current_sphere_id,
            event_id=EventId(self.current_event.pk),
            viewer_id=self.request.context.current_user_id,
        )

    def _saved_settings_form(self) -> EventSettingsForm:
        override = self.current_event.allow_facilitator_session_edit
        form = EventSettingsForm(
            initial={
                "name": self.current_event.name,
                "slug": self.current_event.slug,
                "description": self.current_event.description,
                "address": self.current_event.address,
                **_stored_images(self.current_event),
                "start_time": localtime(self.current_event.start_time),
                "end_time": localtime(self.current_event.end_time),
                "publication_time": (
                    localtime(self.current_event.publication_time)
                    if self.current_event.publication_time
                    else None
                ),
                "publication": self.current_event.publication_choice.value,
                "allow_facilitator_session_edit": _override_to_choice(value=override),
                "require_session_space": _override_to_choice(
                    value=self.current_event.require_session_space
                ),
                "auto_confirm_sessions": self.current_event.auto_confirm_sessions,
                "use_session_cover_placeholders": (
                    self.current_event.use_session_cover_placeholders
                ),
                "use_participants_label": self.current_event.use_participants_label,
                "parley_enabled": _override_to_choice(
                    value=self.current_event.parley_enabled
                ),
            }
        )
        form.offer_designs(_designs_url(self.current_event.slug))
        return form

    def render_page(
        self,
        *,
        form: EventSettingsForm | None = None,
        deletion_form: EventDeletionConfirmForm | None = None,
    ) -> HttpResponse:
        """Render the General tab, either form bound when it failed to validate."""
        form = form or self._saved_settings_form()
        self._apply_facilitator_choices(form)
        context = self.panel_context()
        context["active_nav"] = "settings"
        context["active_tab"] = "general"
        context["tab_urls"] = settings_tab_urls(self.current_event.slug)
        context["form"] = form
        context["deletion"] = self._deletion_ballot()
        context["deletion_form"] = deletion_form or EventDeletionConfirmForm(
            event_name=self.current_event.name
        )
        return TemplateResponse(self.request, "panel/settings.html", context)

    def get(self, _request: PanelRequest, **_kwargs: str) -> HttpResponse:
        return self.render_page()

    def post(self, _request: PanelRequest, slug: str) -> HttpResponse:
        form = EventSettingsForm(
            self.request.POST,
            self.request.FILES,
            initial=_stored_images(self.current_event),
        )
        form.offer_designs(_designs_url(slug))
        if not form.is_valid():
            return self.render_page(form=form)

        cd = form.cleaned_data
        new_slug = cd["slug"]

        try:
            kept = self._checked_design(
                data=cd.get("cover_design"),
                cover=cd.get("cover_image"),
                uploads=cd.get("cover_design_assets") or [],
            )
            self.request.services.event_settings.update_general(
                sphere_id=self.request.context.current_sphere_id,
                slug=slug,
                data=_event_update_data(cd, new_slug),
                publication=PublicationIntent(
                    choice=PublicationChoice(cd["publication"]),
                    chosen_time=cd.get("publication_time"),
                ),
            )
        except _REFUSALS as error:
            form.add_error(*_refusal(error))
            return self.render_page(form=form)
        except NotFoundError:
            messages.error(self.request, _("Event not found."))
            return redirect("panel:index")

        if kept is not None:
            self.request.services.cover_designs.save(
                event_id=EventId(self.current_event.pk),
                data=kept.data,
                preview=kept.preview,
                assets=kept.assets,
            )
        messages.success(self.request, _("Event settings saved successfully."))
        return redirect("panel:event-settings", slug=new_slug)

    def _checked_design(
        self,
        *,
        data: CoverDesignData | None,
        cover: UploadedFileProtocol | StoredFile | bool | None,
        uploads: Sequence[UploadedFile[bytes]],
    ) -> KeptDesign | None:
        """Read the design posted beside a new cover; none without a new cover.

        Returns:
            The design to keep, or None when there is nothing to keep.

        Raises:
            CoverDesignInvalidError: it names images that did not come with it.
        """
        preview = parse_uploaded_file(cover)
        if data is None or preview is None:
            return None
        self.request.services.cover_designs.check(data=data, asset_count=len(uploads))
        return KeptDesign(data=data, preview=preview, assets=uploads)


class EventDisplaySettingsPageView(EventPanelMixin, View):
    """Display settings page — displayed session fields on cards."""

    request: PanelRequest

    def get(self, _request: PanelRequest, slug: str) -> HttpResponse:
        context = self.panel_context()

        context["active_nav"] = "settings"
        context["active_tab"] = "display"
        context["tab_urls"] = settings_tab_urls(slug)

        display = self.request.services.event_settings.get_display_context(
            sphere_id=self.request.context.current_sphere_id, slug=slug
        )
        context["fields"] = display.fields
        context["shown_on_cards_ids"] = display.shown_on_cards_ids
        context["has_any_fields"] = display.has_any_fields

        return TemplateResponse(self.request, "panel/display-settings.html", context)

    def post(self, _request: PanelRequest, slug: str) -> HttpResponse:
        raw_ids = self.request.POST.getlist("show_on_cards")
        if len(selected_ids := parse_ids(raw_ids)) != len(raw_ids):
            messages.error(self.request, _("Invalid field selection."))
            return redirect("panel:event-display-settings", slug=slug)

        try:
            self.request.services.event_settings.update_shown_on_cards(
                sphere_id=self.request.context.current_sphere_id,
                slug=slug,
                selected_ids=selected_ids,
            )
        except NotFoundError:
            messages.error(self.request, _("Event not found."))
            return redirect("panel:index")

        messages.success(self.request, _("Display settings saved successfully."))
        return redirect("panel:event-display-settings", slug=slug)


class EventProposalSettingsPageView(EventPanelMixin, View):
    """Proposal settings page — description, dates, apply-to-categories."""

    request: PanelRequest

    def get(self, _request: PanelRequest, slug: str) -> HttpResponse:
        context = self.panel_context()

        context["active_nav"] = "settings"
        context["active_tab"] = "proposals"
        context["tab_urls"] = settings_tab_urls(slug)
        proposal_settings = self.request.services.event_settings.get_proposal_settings(
            sphere_id=self.request.context.current_sphere_id, slug=slug
        )
        context["form"] = ProposalSettingsForm(
            initial={
                "proposal_description": proposal_settings.description,
                "proposal_start_time": (
                    localtime(self.current_event.proposal_start_time)
                    if self.current_event.proposal_start_time
                    else None
                ),
                "proposal_end_time": (
                    localtime(self.current_event.proposal_end_time)
                    if self.current_event.proposal_end_time
                    else None
                ),
                "allow_anonymous_proposals": (
                    proposal_settings.allow_anonymous_proposals
                ),
            }
        )
        return TemplateResponse(self.request, "panel/proposal-settings.html", context)

    def post(self, _request: PanelRequest, slug: str) -> HttpResponse:
        form = ProposalSettingsForm(self.request.POST)
        if not form.is_valid():
            for field_errors in form.errors.values():
                messages.error(self.request, str(field_errors[0]))
            return redirect("panel:event-proposal-settings", slug=slug)

        cd = form.cleaned_data
        data: ProposalSettingsUpdateData = {
            "description": cd.get("proposal_description") or "",
            "proposal_start_time": cd.get("proposal_start_time"),
            "proposal_end_time": cd.get("proposal_end_time"),
            "allow_anonymous_proposals": bool(cd.get("allow_anonymous_proposals")),
            "apply_dates_to_categories": bool(cd.get("apply_dates_to_categories")),
        }

        try:
            self.request.services.event_settings.update_proposal_settings(
                sphere_id=self.request.context.current_sphere_id, slug=slug, data=data
            )
        except NotFoundError:
            messages.error(self.request, _("Event not found."))
            return redirect("panel:index")

        messages.success(self.request, _("Proposal settings saved successfully."))
        return redirect("panel:event-proposal-settings", slug=slug)


class EventIntegrationSettingsPageView(EventPanelMixin, View):
    """Integrations tab — flat CRUD list across all kinds."""

    request: PanelRequest

    def get(self, _request: PanelRequest, slug: str) -> HttpResponse:
        context = self.panel_context()

        context["active_nav"] = "settings"
        context["active_tab"] = "integrations"
        context["tab_urls"] = settings_tab_urls(slug)
        context["integrations"] = (
            self.request.services.event_integrations.list_for_event(
                self.current_event.pk
            )
        )
        return TemplateResponse(
            self.request, "panel/integration-settings.html", context
        )
