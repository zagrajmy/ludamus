"""Integration tests for the session buckets panel pages."""

from http import HTTPStatus
from unittest.mock import ANY

from django.contrib import messages
from django.urls import reverse

from ludamus.links.db.django.models import SessionBucket
from ludamus.pacts.session_buckets import (
    BucketColor,
    BucketRole,
    RankedSessionBucketDTO,
    SessionBucketDTO,
)
from tests.integration.conftest import EventFactory, SphereFactory
from tests.integration.utils import (
    FormErrorsMatcher,
    assert_login_required,
    assert_response,
)
from tests.integration.web.panel.helpers import (
    assert_event_not_found,
    assert_not_a_manager,
    panel_context,
)

LIST_TEMPLATE = "panel/session-buckets.html"
FORM_TEMPLATE = "panel/session-bucket-form.html"
INFO_CLASS = "bg-info-bg text-info-text"
ONLY_BUCKET_REASON = "The only bucket cannot be deleted."
RECEIVES_NEW = "Receives new proposals."
READY_TO_PLAN = "Its sessions can go on the schedule."
DUPLICATE_NAME_ERROR = (
    "A bucket with this name already exists in this event. Pick another name."
)
INVALID_COLOUR_ERROR = (
    "Select a valid choice. #ff0000 is not one of the available choices."
)


def _list_url(event):
    return reverse("panel:session-buckets", kwargs={"slug": event.slug})


def _create_url(event):
    return reverse("panel:session-bucket-create", kwargs={"slug": event.slug})


def _edit_url(event, bucket):
    return reverse(
        "panel:session-bucket-edit", kwargs={"slug": event.slug, "pk": bucket.pk}
    )


def _delete_url(event, bucket):
    return reverse(
        "panel:session-bucket-delete", kwargs={"slug": event.slug, "pk": bucket.pk}
    )


def _post_data(**overrides):
    data = {"name": "Copy-edited", "icon": "pencil", "color": "info", "order": "1"}
    data.update(overrides)
    return data


def _bucket(event, **overrides):
    data = {
        "event": event,
        "name": "Inbox",
        "order": 0,
        "icon": "inbox",
        "color": BucketColor.INFO.value,
    }
    data.update(overrides)
    return SessionBucket.objects.create(**data)


def _foreign_bucket():
    # Another sphere, so the sidebar's event list stays a single event.
    return _bucket(EventFactory(sphere=SphereFactory(name="Other"), slug="foreign"))


def _row(bucket, *, role, role_label, undeletable_reason=None):
    return {
        "bucket": RankedSessionBucketDTO(
            **SessionBucketDTO.model_validate(bucket).model_dump(), role=role
        ),
        "color_class": INFO_CLASS,
        "role_label": role_label,
        "undeletable_reason": undeletable_reason,
    }


def _context(event, **extra):
    return {**panel_context(event, active_nav="session-buckets"), **extra}


def _assert_bucket_not_found(response, event):
    assert_response(
        response,
        HTTPStatus.FOUND,
        messages=[(messages.ERROR, "Bucket not found.")],
        url=_list_url(event),
    )


class TestSessionBucketsList:
    def test_get_redirects_anonymous_user_to_login(self, client, event):
        url = _list_url(event)

        response = client.get(url)

        assert_login_required(response, url)

    def test_get_redirects_non_manager_user(self, authenticated_client, event):
        response = authenticated_client.get(_list_url(event))

        assert_not_a_manager(response)

    def test_get_redirects_when_event_not_found(self, panel_client):
        response = panel_client.get(
            reverse("panel:session-buckets", kwargs={"slug": "nonexistent"})
        )

        assert_event_not_found(response)

    def test_shows_empty_state_for_an_event_without_buckets(self, panel_client, event):
        response = panel_client.get(_list_url(event))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=LIST_TEMPLATE,
            context_data=_context(event, rows=[]),
        )

    def test_names_the_first_and_the_last_bucket_of_this_event(
        self, panel_client, event
    ):
        ready = _bucket(event, name="Ready", order=2)
        middle = _bucket(event, name="On hold", order=1)
        inbox = _bucket(event, name="Inbox", order=0)
        _foreign_bucket()

        response = panel_client.get(_list_url(event))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=LIST_TEMPLATE,
            context_data=_context(
                event,
                rows=[
                    _row(inbox, role=BucketRole.RECEIVES_NEW, role_label=RECEIVES_NEW),
                    _row(middle, role=None, role_label=None),
                    _row(
                        ready, role=BucketRole.READY_TO_PLAN, role_label=READY_TO_PLAN
                    ),
                ],
            ),
        )

    def test_a_single_bucket_is_both_ends_and_cannot_be_deleted(
        self, panel_client, event
    ):
        only = _bucket(event)

        response = panel_client.get(_list_url(event))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=LIST_TEMPLATE,
            context_data=_context(
                event,
                rows=[
                    _row(
                        only,
                        role=BucketRole.RECEIVES_NEW_AND_READY_TO_PLAN,
                        role_label=f"{RECEIVES_NEW} {READY_TO_PLAN}",
                        undeletable_reason=ONLY_BUCKET_REASON,
                    )
                ],
            ),
        )


class TestSessionBucketCreate:
    def test_get_redirects_anonymous_user_to_login(self, client, event):
        url = _create_url(event)

        response = client.get(url)

        assert_login_required(response, url)

    def test_post_redirects_non_manager_user(self, authenticated_client, event):
        response = authenticated_client.post(_create_url(event), data=_post_data())

        assert_not_a_manager(response)
        assert not SessionBucket.objects.exists()

    def test_get_shows_an_empty_form(self, panel_client, event):
        response = panel_client.get(_create_url(event))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=FORM_TEMPLATE,
            context_data=_context(event, form=ANY, bucket=None),
        )

    def test_post_creates_the_bucket_and_redirects(self, panel_client, event):
        order = 1

        response = panel_client.post(_create_url(event), data=_post_data())

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Bucket created.")],
            url=_list_url(event),
        )
        bucket = SessionBucket.objects.get(event=event)
        assert (bucket.name, bucket.icon, bucket.color, bucket.order) == (
            "Copy-edited",
            "pencil",
            "info",
            order,
        )

    def test_post_re_renders_a_name_another_bucket_holds(self, panel_client, event):
        _bucket(event, name="Inbox")

        response = panel_client.post(_create_url(event), data=_post_data(name="inbox"))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=FORM_TEMPLATE,
            context_data=_context(
                event, form=FormErrorsMatcher(name=[DUPLICATE_NAME_ERROR]), bucket=None
            ),
        )
        assert SessionBucket.objects.filter(event=event).count() == 1

    def test_post_re_renders_an_icon_name_that_does_not_exist(
        self, panel_client, event
    ):
        response = panel_client.post(
            _create_url(event), data=_post_data(icon="no-such-icon")
        )

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=FORM_TEMPLATE,
            context_data=_context(
                event,
                form=FormErrorsMatcher(
                    icon=["No icon has this name. Pick a name from heroicons.com."]
                ),
                bucket=None,
            ),
        )
        assert not SessionBucket.objects.exists()

    def test_post_re_renders_an_order_beyond_the_database_column(
        self, panel_client, event
    ):
        response = panel_client.post(
            _create_url(event), data=_post_data(order="2147483648")
        )

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=FORM_TEMPLATE,
            context_data=_context(
                event,
                form=FormErrorsMatcher(
                    order=["Ensure this value is less than or equal to 2147483647."]
                ),
                bucket=None,
            ),
        )
        assert not SessionBucket.objects.exists()


class TestSessionBucketEdit:
    def test_get_shows_the_stored_bucket(self, panel_client, event):
        bucket = _bucket(event)

        response = panel_client.get(_edit_url(event, bucket))

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=FORM_TEMPLATE,
            context_data=_context(
                event, form=ANY, bucket=SessionBucketDTO.model_validate(bucket)
            ),
        )

    def test_post_renames_recolours_and_reorders_the_bucket(self, panel_client, event):
        bucket = _bucket(event)
        new_order = 7

        response = panel_client.post(
            _edit_url(event, bucket),
            data=_post_data(name="Triage", color="danger", order=str(new_order)),
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Bucket saved.")],
            url=_list_url(event),
        )
        bucket.refresh_from_db()
        assert (bucket.name, bucket.color, bucket.order) == (
            "Triage",
            "danger",
            new_order,
        )

    def test_post_re_renders_the_bucket_beside_the_invalid_form(
        self, panel_client, event
    ):
        bucket = _bucket(event)

        response = panel_client.post(
            _edit_url(event, bucket), data=_post_data(color="#ff0000")
        )

        assert_response(
            response,
            HTTPStatus.OK,
            template_name=FORM_TEMPLATE,
            context_data=_context(
                event,
                form=FormErrorsMatcher(color=[INVALID_COLOUR_ERROR]),
                bucket=SessionBucketDTO.model_validate(bucket),
            ),
        )
        assert SessionBucket.objects.get(pk=bucket.pk).color == "info"

    def test_get_rejects_a_bucket_from_another_event(self, panel_client, event):
        foreign = _foreign_bucket()

        response = panel_client.get(_edit_url(event, foreign))

        _assert_bucket_not_found(response, event)

    def test_post_rejects_a_bucket_from_another_event(self, panel_client, event):
        foreign = _foreign_bucket()

        response = panel_client.post(_edit_url(event, foreign), data=_post_data())

        _assert_bucket_not_found(response, event)
        foreign.refresh_from_db()
        assert foreign.name == "Inbox"


class TestSessionBucketDelete:
    def test_post_redirects_anonymous_user_to_login(self, client, event):
        url = _delete_url(event, _bucket(event))

        response = client.post(url)

        assert_login_required(response, url)

    def test_post_redirects_non_manager_user(self, authenticated_client, event):
        bucket = _bucket(event)

        response = authenticated_client.post(_delete_url(event, bucket))

        assert_not_a_manager(response)
        assert SessionBucket.objects.filter(pk=bucket.pk).exists()

    def test_post_deletes_one_of_several_buckets(self, panel_client, event):
        bucket = _bucket(event)
        kept = _bucket(event, name="Ready", order=1)

        response = panel_client.post(_delete_url(event, bucket))

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Bucket deleted.")],
            url=_list_url(event),
        )
        assert list(SessionBucket.objects.filter(event=event)) == [kept]

    def test_post_refuses_the_last_bucket_of_the_event(self, panel_client, event):
        bucket = _bucket(event)

        response = panel_client.post(_delete_url(event, bucket))

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[
                (
                    messages.ERROR,
                    "An event needs at least one bucket, so the last one stays.",
                )
            ],
            url=_list_url(event),
        )
        assert SessionBucket.objects.filter(pk=bucket.pk).exists()

    def test_post_rejects_a_bucket_from_another_event(self, panel_client, event):
        _bucket(event)
        _bucket(event, name="Ready", order=1)
        foreign = _foreign_bucket()

        response = panel_client.post(_delete_url(event, foreign))

        _assert_bucket_not_found(response, event)
        assert SessionBucket.objects.filter(pk=foreign.pk).exists()
