"""Staff erase an account and its data everywhere, on the person's request.

Anyone who is not staff gets a 404, as if the pages were not there.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import TYPE_CHECKING

from django.contrib import messages
from django.http import Http404
from django.shortcuts import redirect
from django.template.response import TemplateResponse
from django.urls import reverse
from django.utils.http import urlencode
from django.utils.translation import gettext as _
from django.utils.translation import gettext_lazy

from ludamus.gates.web.django.staff.forms import AccountLookupForm
from ludamus.gates.web.django.staff.gate import StaffGate
from ludamus.pacts.erasure import (
    AccountErasureError,
    ErasureErrorCode,
    ErasureFailure,
    ErasureOutcome,
    ErasureStep,
)

if TYPE_CHECKING:
    from django.http import HttpResponseRedirect
    from django.utils.functional import _StrPromise

    from ludamus.gates.web.django.entities import AuthenticatedRootRequest
    from ludamus.pacts.erasure import (
        ErasureReportDTO,
        ErasureStepResult,
        ErasureTargetDTO,
    )

_ERRORS: dict[ErasureErrorCode, _StrPromise] = {
    ErasureErrorCode.UNKNOWN_ACCOUNT: gettext_lazy(
        "No single account matches. Give its username, slug or email."
    ),
    ErasureErrorCode.OWN_ACCOUNT: gettext_lazy(
        "This is your own account. Ask someone else on staff."
    ),
}
_STEP_NAMES: dict[ErasureStep, _StrPromise] = {
    ErasureStep.CHAT: gettext_lazy("Chat"),
    ErasureStep.ANALYTICS: gettext_lazy("Analytics"),
    ErasureStep.SIGN_IN: gettext_lazy("Sign-in"),
    ErasureStep.ACCOUNT: gettext_lazy("Account"),
}
_SERVICES: dict[ErasureStep, _StrPromise] = {
    ErasureStep.CHAT: gettext_lazy("The chat"),
    ErasureStep.ANALYTICS: gettext_lazy("PostHog"),
    ErasureStep.SIGN_IN: gettext_lazy("Auth0"),
}
_ERASED: dict[ErasureStep, _StrPromise] = {
    ErasureStep.CHAT: gettext_lazy("messages, reactions and read marks erased."),
    ErasureStep.ANALYTICS: gettext_lazy(
        "PostHog queued the person, events and recordings for deletion."
    ),
    ErasureStep.SIGN_IN: gettext_lazy("the Auth0 user is deleted."),
}
_NOT_CONFIGURED: dict[ErasureStep, _StrPromise] = {
    ErasureStep.CHAT: gettext_lazy(
        "erasure is not set up. Add the chat signing key to the settings,"
        " then erase again."
    ),
    ErasureStep.ANALYTICS: gettext_lazy(
        "erasure is not set up. Add the PostHog project id and personal API"
        " key to the settings, then erase again."
    ),
    ErasureStep.SIGN_IN: gettext_lazy(
        "erasure is not set up. Add the Auth0 management keys to the settings,"
        " then erase again."
    ),
}


def _step_text(result: ErasureStepResult, *, name: str) -> str:
    match result.outcome:
        case ErasureOutcome.ERASED if result.step == ErasureStep.ACCOUNT:
            detail = _("%(name)s and everything tied to it deleted.") % {"name": name}
        case ErasureOutcome.ERASED:
            detail = str(_ERASED[result.step])
        case ErasureOutcome.NOT_USED:
            detail = _("not in use here, nothing to erase.")
        case ErasureOutcome.NEVER_SIGNED_IN:
            detail = _("this account never signed in.")
        case _ if result.step == ErasureStep.ACCOUNT:
            detail = _(
                "kept, but deactivated, until every service above is erased."
                " Erase it again."
            )
        case _ if result.failure == ErasureFailure.NOT_CONFIGURED:
            detail = str(_NOT_CONFIGURED[result.step])
        case _ if result.failure == ErasureFailure.UNREACHABLE:
            detail = _("%(service)s did not answer. Erase again.") % {
                "service": _SERVICES[result.step]
            }
        case _:
            detail = _(
                "%(service)s refused the deletion (HTTP %(status)s)."
                " Check its key, then erase again."
            ) % {"service": _SERVICES[result.step], "status": result.status}
    return f"{_STEP_NAMES[result.step]}: {detail}"


def _level(result: ErasureStepResult) -> int:
    match result.outcome:
        case ErasureOutcome.ERASED:
            return messages.SUCCESS
        case ErasureOutcome.FAILED if result.step == ErasureStep.ACCOUNT:
            return messages.WARNING
        case ErasureOutcome.FAILED:
            return messages.ERROR
        case _:
            return messages.INFO


def _report(request: AuthenticatedRootRequest, report: ErasureReportDTO) -> None:
    for result in report.steps:
        messages.add_message(
            request, _level(result), _step_text(result, name=report.name)
        )


class StaffErasurePageView(StaffGate):
    request: AuthenticatedRootRequest

    @staticmethod
    def get(request: AuthenticatedRootRequest) -> TemplateResponse:
        services = request.services.account_erasure
        actor_id = request.context.current_user_id
        services.ensure_staff(actor_id=actor_id)
        form = AccountLookupForm(request.GET or None)
        target: ErasureTargetDTO | None = None
        if form.is_valid():
            try:
                target = services.preview(
                    actor_id=actor_id, identifier=form.cleaned_data["account"]
                )
            except AccountErasureError as error:
                form.add_error("account", str(_ERRORS[error.code]))
        return TemplateResponse(
            request, "staff/erasure.html", {"form": form, "target": target}
        )


class StaffEraseActionView(StaffGate):
    request: AuthenticatedRootRequest

    @staticmethod
    def post(request: AuthenticatedRootRequest, slug: str) -> HttpResponseRedirect:
        erasure_url = reverse("web:staff:erasure")
        try:
            report = request.services.account_erasure.erase(
                actor_id=request.context.current_user_id,
                slug=slug,
                now=datetime.now(UTC),
            )
        except AccountErasureError as error:
            if error.code == ErasureErrorCode.UNKNOWN_ACCOUNT:
                raise Http404 from error
            messages.error(request, str(_ERRORS[error.code]))
            return redirect(erasure_url)
        _report(request, report)
        if report.account_erased:
            return redirect(erasure_url)
        return redirect(f"{erasure_url}?{urlencode({'account': slug})}")
