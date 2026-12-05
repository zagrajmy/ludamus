"""Session bucket views (the organizer's own steps for sorting sessions)."""

from __future__ import annotations

from typing import TYPE_CHECKING, TypedDict

from django.contrib import messages
from django.shortcuts import redirect
from django.template.response import TemplateResponse
from django.urls import reverse
from django.utils.translation import gettext as _
from django.views.generic.base import View

from ludamus.gates.web.django.event.panel.forms import (
    BUCKET_COLOR_CLASSES,
    SessionBucketForm,
)
from ludamus.gates.web.django.event.panel.views.base import (
    EventPanelMixin,
    PanelContext,
)
from ludamus.gates.web.django.redirects import RedirectError
from ludamus.pacts.errors import NotFoundError
from ludamus.pacts.session_buckets import (
    DuplicateSessionBucketNameError,
    LastSessionBucketError,
    SessionBucketData,
    SessionBucketDTO,
)

if TYPE_CHECKING:
    from django.http import HttpResponse

    from ludamus.gates.web.django.panel import PanelNavContext, PanelRequest

_LIST_URL = "panel:session-buckets"
_FORM_TEMPLATE = "panel/session-bucket-form.html"


class _BucketRow(TypedDict):
    bucket: SessionBucketDTO
    color_class: str
    # The ends of the order carry the workflow, so the list names them.
    receives_new: bool
    ready_to_plan: bool
    undeletable_reason: str | None


class _BucketsContext(TypedDict):
    rows: list[_BucketRow]


class _BucketFormContext(TypedDict):
    form: SessionBucketForm
    bucket: SessionBucketDTO | None


def _form_context(
    form: SessionBucketForm, bucket: SessionBucketDTO | None
) -> _BucketFormContext:
    return {"form": form, "bucket": bucket}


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
        context.update(_form_context(form, bucket))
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
        buckets = self.request.services.session_buckets.list_buckets(
            self.current_event.pk
        )
        last = len(buckets) - 1
        undeletable_reason = (
            _("The only bucket cannot be deleted.") if last == 0 else None
        )
        rows: _BucketsContext = {
            "rows": [
                {
                    "bucket": bucket,
                    "color_class": BUCKET_COLOR_CLASSES[bucket.color],
                    "receives_new": position == 0,
                    "ready_to_plan": position == last,
                    "undeletable_reason": undeletable_reason,
                }
                for position, bucket in enumerate(buckets)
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

    def get(self, _request: PanelRequest, slug: str, pk: int) -> HttpResponse:
        bucket = self.read_bucket(slug, pk)
        return self.render_form(SessionBucketForm(initial=bucket.model_dump()), bucket)

    def post(self, _request: PanelRequest, slug: str, pk: int) -> HttpResponse:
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

    def post(self, _request: PanelRequest, slug: str, pk: int) -> HttpResponse:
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
