from datetime import UTC, datetime, timedelta

import pytest
from django.core.management import call_command
from django.urls import reverse

from ludamus.links.db.django.models import Notification, NotificationSubscription
from ludamus.pacts.notifications import NotificationKind
from ludamus.pacts.sphere import SphereVisibility
from tests.integration.conftest import (
    EmailSubscriptionFactory,
    EventFactory,
    UserFactory,
)


def _published_event(sphere, *, published_ago=timedelta(minutes=5)):
    start = datetime.now(UTC) + timedelta(days=30)
    return EventFactory(
        sphere=sphere,
        start_time=start,
        end_time=start + timedelta(hours=8),
        publication_time=datetime.now(UTC) - published_ago,
        subscribers_announced_at=None,
    )


@pytest.mark.usefixtures("sixteen_plus_user")
class TestAnnouncePublishedEvents:
    def test_tells_subscribers_about_a_newly_published_event(
        self,
        non_root_sphere,
        active_user,
        mailoutbox,
        django_capture_on_commit_callbacks,
    ):
        EmailSubscriptionFactory(sphere=non_root_sphere, user=active_user)
        event = _published_event(non_root_sphere)

        with django_capture_on_commit_callbacks(execute=True):
            call_command("announce_published_events")

        assert len(mailoutbox) == 1
        assert mailoutbox[0].to == [active_user.email]
        path = reverse("web:chronology:event", kwargs={"slug": event.slug})
        assert f"https://{non_root_sphere.site.domain}{path}" in mailoutbox[0].body
        notification = Notification.objects.get(recipient=active_user)
        assert notification.kind == NotificationKind.SPHERE_EVENT_PUBLISHED.value
        assert non_root_sphere.name in notification.title
        event.refresh_from_db()
        assert event.subscribers_announced_at is not None

    def test_runs_twice_without_announcing_twice(
        self,
        non_root_sphere,
        active_user,
        mailoutbox,
        django_capture_on_commit_callbacks,
    ):
        EmailSubscriptionFactory(sphere=non_root_sphere, user=active_user)
        _published_event(non_root_sphere)

        with django_capture_on_commit_callbacks(execute=True):
            call_command("announce_published_events")
            call_command("announce_published_events")

        assert len(mailoutbox) == 1

    def test_leaves_an_unpublished_event_alone(
        self,
        non_root_sphere,
        active_user,
        mailoutbox,
        django_capture_on_commit_callbacks,
    ):
        EmailSubscriptionFactory(sphere=non_root_sphere, user=active_user)
        event = _published_event(non_root_sphere)
        event.publication_time = datetime.now(UTC) + timedelta(days=1)
        event.save(update_fields=["publication_time"])

        with django_capture_on_commit_callbacks(execute=True):
            call_command("announce_published_events")

        assert mailoutbox == []
        event.refresh_from_db()
        assert event.subscribers_announced_at is None

    def test_leaves_an_unlisted_event_alone(
        self,
        non_root_sphere,
        active_user,
        mailoutbox,
        django_capture_on_commit_callbacks,
    ):
        EmailSubscriptionFactory(sphere=non_root_sphere, user=active_user)
        event = _published_event(non_root_sphere)
        event.visibility = "unlisted"
        event.save(update_fields=["visibility"])

        with django_capture_on_commit_callbacks(execute=True):
            call_command("announce_published_events")

        assert mailoutbox == []
        event.refresh_from_db()
        assert event.subscribers_announced_at is None

    def test_stamps_an_event_whose_sphere_nobody_follows(
        self, non_root_sphere, mailoutbox, django_capture_on_commit_callbacks
    ):
        # Otherwise the first subscriber would be greeted with a backlog.
        event = _published_event(non_root_sphere)

        with django_capture_on_commit_callbacks(execute=True):
            call_command("announce_published_events")

        assert mailoutbox == []
        event.refresh_from_db()
        assert event.subscribers_announced_at is not None

    def test_notifies_a_subscriber_without_an_email_address_in_app_only(
        self, non_root_sphere, mailoutbox, django_capture_on_commit_callbacks
    ):
        quiet = UserFactory(username="no-email", email="", age_band="16_plus")
        EmailSubscriptionFactory(sphere=non_root_sphere, user=quiet)
        _published_event(non_root_sphere)

        with django_capture_on_commit_callbacks(execute=True):
            call_command("announce_published_events")

        assert mailoutbox == []
        assert Notification.objects.filter(recipient=quiet).exists()

    def test_rings_the_bell_of_a_follower_who_never_asked_for_email(
        self,
        non_root_sphere,
        active_user,
        mailoutbox,
        django_capture_on_commit_callbacks,
    ):
        NotificationSubscription.objects.create(
            sphere=non_root_sphere, user=active_user, source="visit"
        )
        _published_event(non_root_sphere)

        with django_capture_on_commit_callbacks(execute=True):
            call_command("announce_published_events")

        assert mailoutbox == []
        notification = Notification.objects.get(recipient=active_user)
        assert notification.kind == NotificationKind.SPHERE_EVENT_PUBLISHED.value

    def test_mails_a_muted_subscriber_who_asked_for_email_and_rings_no_bell(
        self,
        non_root_sphere,
        active_user,
        mailoutbox,
        django_capture_on_commit_callbacks,
    ):
        EmailSubscriptionFactory(sphere=non_root_sphere, user=active_user, muted=True)
        _published_event(non_root_sphere)

        with django_capture_on_commit_callbacks(execute=True):
            call_command("announce_published_events")

        assert [mail.to for mail in mailoutbox] == [[active_user.email]]
        assert not Notification.objects.filter(recipient=active_user).exists()

    def test_tells_nothing_to_a_muted_follower_without_email(
        self,
        non_root_sphere,
        active_user,
        mailoutbox,
        django_capture_on_commit_callbacks,
    ):
        NotificationSubscription.objects.create(
            sphere=non_root_sphere, user=active_user, muted=True, source="visit"
        )
        _published_event(non_root_sphere)

        with django_capture_on_commit_callbacks(execute=True):
            call_command("announce_published_events")

        assert mailoutbox == []
        assert not Notification.objects.filter(recipient=active_user).exists()

    def test_keeps_a_private_sphere_s_events_to_itself(
        self,
        non_root_sphere,
        active_user,
        mailoutbox,
        django_capture_on_commit_callbacks,
    ):
        EmailSubscriptionFactory(sphere=non_root_sphere, user=active_user)
        non_root_sphere.visibility = SphereVisibility.PRIVATE
        non_root_sphere.save()
        _published_event(non_root_sphere)

        with django_capture_on_commit_callbacks(execute=True):
            call_command("announce_published_events")

        assert mailoutbox == []
        assert not Notification.objects.exists()


@pytest.mark.parametrize("age_band", ("unknown", "13_15"))
def test_a_subscriber_without_a_16_plus_range_hears_nothing(
    non_root_sphere, mailoutbox, django_capture_on_commit_callbacks, age_band
):
    young = UserFactory(username="young", age_band=age_band)
    EmailSubscriptionFactory(sphere=non_root_sphere, user=young)
    event = _published_event(non_root_sphere)

    with django_capture_on_commit_callbacks(execute=True):
        call_command("announce_published_events")

    assert mailoutbox == []
    assert not Notification.objects.filter(recipient=young).exists()
    event.refresh_from_db()
    assert event.subscribers_announced_at is not None


@pytest.mark.usefixtures("sixteen_plus_user")
def test_the_root_sphere_s_events_ring_nobody(
    sphere, active_user, mailoutbox, django_capture_on_commit_callbacks
):
    NotificationSubscription.objects.create(
        sphere=sphere, user=active_user, source="visit"
    )
    event = _published_event(sphere)

    with django_capture_on_commit_callbacks(execute=True):
        call_command("announce_published_events")

    assert mailoutbox == []
    assert not Notification.objects.filter(recipient=active_user).exists()
    event.refresh_from_db()
    assert event.subscribers_announced_at is not None
