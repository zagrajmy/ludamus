"""Session bucket views (the organizer's own steps for sorting sessions)."""

from __future__ import annotations

from typing import TYPE_CHECKING, TypedDict

from django.contrib import messages
from django.shortcuts import redirect
from django.template.response import TemplateResponse
from django.urls import reverse
from django.utils.translation import gettext as _
from django.views.generic.base import View

from ludamus.gates.web.django.event.panel.forms import SessionBucketForm
from ludamus.gates.web.django.event.panel.views.base import (
    EventPanelMixin,
    PanelContext,
)
from ludamus.gates.web.django.redirects import RedirectError
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.session_buckets import (
    BucketColor,
    BucketRole,
    DuplicateSessionBucketNameError,
    LastSessionBucketError,
    RankedSessionBucketDTO,
    SessionBucketData,
    SessionBucketDTO,
)

if TYPE_CHECKING:
    from django.http import HttpResponse

    from ludamus.gates.web.django.panel import PanelNavContext, PanelRequest

_LIST_URL = "panel:session-buckets"
_FORM_TEMPLATE = "panel/session-bucket-form.html"
_COLOR_CLASSES = {
    BucketColor.WARNING: "bg-warning-bg text-warning-text",
    BucketColor.INFO: "bg-info-bg text-info-text",
    BucketColor.DANGER: "bg-danger-bg text-danger-text",
    BucketColor.SUCCESS: "bg-success-bg text-success-text",
    BucketColor.NEUTRAL: "bg-bg-tertiary text-foreground-muted",
    BucketColor.PRIMARY: "bg-primary-light text-primary",
}


class _BucketRow(TypedDict):
    bucket: RankedSessionBucketDTO
    color_class: str
    role_label: str | None
    undeletable_reason: str | None


class _BucketsContext(TypedDict):
    rows: list[_BucketRow]


class _BucketFormContext(TypedDict):
    form: SessionBucketForm
    bucket: SessionBucketDTO | None


def _bucket_not_found(slug: str) -> RedirectError:
    return RedirectError(
        reverse(_LIST_URL, kwargs={"slug": slug}), error=_("Bucket not found.")
    )


def _add_duplicate_name_error(form: SessionBucketForm) -> None:
    msg = _("A bucket with this name already exists in this event. Pick another name.")
    form.add_error("name", msg)


class SessionBucketsViewMixin(EventPanelMixin):
    request: PanelRequest

    def nav_context(self) -> PanelContext:
        context = self.panel_context()
        nav: PanelNavContext = {"active_nav": "session-buckets"}
        context.update(nav)
        return context

    def render_form(
        self, form: SessionBucketForm, bucket: SessionBucketDTO | None
    ) -> HttpResponse:
        context = self.nav_context()
        form_context: _BucketFormContext = {"form": form, "bucket": bucket}
        context.update(form_context)
        return TemplateResponse(self.request, _FORM_TEMPLATE, context)

    def read_bucket(self, slug: str, pk: int) -> SessionBucketDTO:
        try:
            return self.request.services.session_buckets.read(
                event_pk=self.current_event.pk, pk=pk
            )
        except NotFoundError as exc:
            raise _bucket_not_found(slug) from exc


class SessionBucketsPageView(SessionBucketsViewMixin, View):
    request: PanelRequest

    def get(self, _request: PanelRequest, **_kwargs: str) -> HttpResponse:
        context = self.nav_context()
        service = self.request.services.session_buckets
        buckets = service.list_buckets(self.current_event.pk)
        undeletable = service.undeletable_pks(self.current_event.pk)
        role_labels = {
            BucketRole.RECEIVES_NEW: _("Receives new proposals."),
            BucketRole.READY_TO_PLAN: _("Its sessions can go on the schedule."),
            BucketRole.RECEIVES_NEW_AND_READY_TO_PLAN: _(
                "Receives new proposals. Its sessions can go on the schedule."
            ),
        }
        rows: _BucketsContext = {
            "rows": [
                {
                    "bucket": bucket,
                    "color_class": _COLOR_CLASSES[bucket.color],
                    "role_label": role_labels[bucket.role] if bucket.role else None,
                    "undeletable_reason": (
                        _("The only bucket cannot be deleted.")
                        if bucket.pk in undeletable
                        else None
                    ),
                }
                for bucket in buckets
            ]
        }
        context.update(rows)
        return TemplateResponse(self.request, "panel/session-buckets.html", context)


class SessionBucketCreatePageView(SessionBucketsViewMixin, View):
    request: PanelRequest

    def get(self, _request: PanelRequest, **_kwargs: str) -> HttpResponse:
        return self.render_form(SessionBucketForm(), None)

    def post(self, _request: PanelRequest, slug: str) -> HttpResponse:
        form = SessionBucketForm(self.request.POST)
        if form.is_valid():
            try:
                self.request.services.session_buckets.create(
                    self.current_event.pk,
                    SessionBucketData.model_validate(form.cleaned_data),
                )
            except DuplicateSessionBucketNameError:
                _add_duplicate_name_error(form)
            else:
                messages.success(self.request, _("Bucket created."))
                return redirect(_LIST_URL, slug=slug)
        return self.render_form(form, None)


class SessionBucketEditPageView(SessionBucketsViewMixin, View):
    request: PanelRequest

    def get(self, _request: PanelRequest, *, slug: str, pk: int) -> HttpResponse:
        bucket = self.read_bucket(slug, pk)
        return self.render_form(SessionBucketForm(initial=bucket.model_dump()), bucket)

    def post(self, _request: PanelRequest, *, slug: str, pk: int) -> HttpResponse:
        bucket = self.read_bucket(slug, pk)
        form = SessionBucketForm(self.request.POST)
        if form.is_valid():
            try:
                self.request.services.session_buckets.update(
                    event_pk=self.current_event.pk,
                    pk=pk,
                    data=SessionBucketData.model_validate(form.cleaned_data),
                )
            except DuplicateSessionBucketNameError:
                _add_duplicate_name_error(form)
            except NotFoundError as exc:
                raise _bucket_not_found(slug) from exc
            else:
                messages.success(self.request, _("Bucket saved."))
                return redirect(_LIST_URL, slug=slug)
        return self.render_form(form, bucket)


class SessionBucketDeleteActionView(SessionBucketsViewMixin, View):
    request: PanelRequest
    http_method_names = ("post",)

    def post(self, _request: PanelRequest, *, slug: str, pk: int) -> HttpResponse:
        try:
            self.request.services.session_buckets.delete(
                event_pk=self.current_event.pk, pk=pk
            )
        except NotFoundError as exc:
            raise _bucket_not_found(slug) from exc
        except LastSessionBucketError:
            messages.error(
                self.request,
                _("An event needs at least one bucket, so the last one stays."),
            )
            return redirect(_LIST_URL, slug=slug)
        messages.success(self.request, _("Bucket deleted."))
        return redirect(_LIST_URL, slug=slug)
