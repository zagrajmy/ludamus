import json
from datetime import timedelta
from http import HTTPStatus
from unittest.mock import ANY

from django.contrib import messages
from django.core.files.uploadedfile import SimpleUploadedFile
from django.urls import reverse
from django.utils import timezone

from ludamus.links.db.django.models import CoverDesign, CoverDesignAsset
from ludamus.pacts.event_deletion import EventDeletionBallotDTO, EventDeletionStep
from tests.integration.conftest import PNG_BYTES, EventFactory, SphereFactory
from tests.integration.utils import (
    FormErrorsMatcher,
    assert_response,
    assert_response_404,
)
from tests.integration.web.panel.helpers import (
    assert_not_a_manager,
    panel_context,
    settings_post_data,
)

SOLO_MANAGER_BALLOT = EventDeletionBallotDTO(
    manager_count=1,
    approvals_needed=1,
    approvals=[],
    next_step=EventDeletionStep.DELETE,
    missing_after_viewer=0,
)

DESIGN = {
    "version": 1,
    "backdrop": "photo",
    "pattern": {
        "amount": 0.4,
        "angle": 0,
        "custom": {"accent": "#f85a3c", "ground": "#f2ede8"},
        "density": 4.6,
        "palette": "hall",
        "pattern": "dice",
        "seed": 1,
    },
    "photo": {"asset": 0, "name": "hall.png", "x": 0.5, "y": 0.25},
    "layers": [
        {
            "kind": "text",
            "align": "left",
            "color": "auto",
            "plate": True,
            "size": 1.2,
            "value": "Edycja 2027",
            "x": 0,
            "y": 0.5,
        },
        {
            "kind": "image",
            "asset": 1,
            "name": "logo.png",
            "plate": False,
            "size": 1,
            "x": 1,
            "y": 1,
        },
    ],
}

UNREADABLE_DESIGN_ERROR = (
    "The cover design could not be read. Open the designer and use the cover again."
)


def png(name: str) -> SimpleUploadedFile:
    return SimpleUploadedFile(name, PNG_BYTES, content_type="image/png")


def settings_url(event) -> str:
    return reverse("panel:event-settings", kwargs={"slug": event.slug})


def designs_url(event) -> str:
    return reverse("panel:event-cover-designs", kwargs={"slug": event.slug})


def asset_url(event, design: CoverDesign, position: int) -> str:
    return reverse(
        "panel:event-cover-design-asset",
        kwargs={"slug": event.slug, "design_id": design.pk, "position": position},
    )


def saved_design(event, *, created_ago: timedelta = timedelta(0)) -> CoverDesign:
    design = CoverDesign.objects.create(event=event, data=DESIGN, preview=png("p.png"))
    CoverDesign.objects.filter(pk=design.pk).update(
        created_at=timezone.now() - created_ago
    )
    for position, name in enumerate(("hall.png", "logo.png")):
        CoverDesignAsset.objects.create(
            design=design, position=position, image=png(name)
        )
    design.refresh_from_db()
    return design


def assert_design_refused(response, event) -> None:
    assert_response(
        response,
        HTTPStatus.OK,
        template_name="panel/settings.html",
        context_data={
            **panel_context(event, active_nav="settings"),
            "is_proposal_active": response.context["is_proposal_active"],
            "active_tab": "general",
            "tab_urls": response.context["tab_urls"],
            "deletion": SOLO_MANAGER_BALLOT,
            "deletion_form": ANY,
            "form": FormErrorsMatcher(cover_design=[UNREADABLE_DESIGN_ERROR]),
        },
    )


def listed(event, design: CoverDesign, *, of) -> dict:
    return {
        "id": design.pk,
        "event": of.name,
        "created": design.created_at.isoformat(),
        "preview": design.preview.url,
        "design": DESIGN,
        "assets": [asset_url(event, design, 0), asset_url(event, design, 1)],
    }


class TestCoverDesignSavedWithSettings:
    def test_keeps_the_design_beside_the_new_cover(self, panel_client, event):
        response = panel_client.post(
            settings_url(event),
            data={
                **settings_post_data(event),
                "cover_image": png("cover.png"),
                "cover_design": json.dumps(DESIGN),
                "cover_design_assets": [png("hall.png"), png("logo.png")],
            },
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Event settings saved successfully.")],
            url=settings_url(event),
        )
        design = CoverDesign.objects.get(event=event)
        assert design.data == DESIGN
        assert design.preview.name.startswith("coverdesigns/")
        assert list(design.assets.values_list("position", flat=True)) == [0, 1]

    def test_keeps_no_design_when_the_cover_was_not_replaced(self, panel_client, event):
        response = panel_client.post(
            settings_url(event),
            data={**settings_post_data(event), "cover_design": json.dumps(DESIGN)},
        )

        assert_response(
            response,
            HTTPStatus.FOUND,
            messages=[(messages.SUCCESS, "Event settings saved successfully.")],
            url=settings_url(event),
        )
        assert not CoverDesign.objects.exists()

    def test_refuses_a_design_it_cannot_read(self, panel_client, event):
        response = panel_client.post(
            settings_url(event),
            data={
                **settings_post_data(event),
                "cover_image": png("cover.png"),
                "cover_design": "{not json",
            },
        )

        assert_design_refused(response, event)
        assert not CoverDesign.objects.exists()
        event.refresh_from_db()
        assert not event.cover_image

    def test_refuses_a_design_that_names_a_missing_image(self, panel_client, event):
        response = panel_client.post(
            settings_url(event),
            data={
                **settings_post_data(event),
                "cover_image": png("cover.png"),
                "cover_design": json.dumps(DESIGN),
                "cover_design_assets": [png("hall.png")],
            },
        )

        assert_design_refused(response, event)
        assert not CoverDesign.objects.exists()


class TestCoverDesignsList:
    def test_lists_the_latest_design_of_each_sphere_event_newest_first(
        self, panel_client, event, sphere
    ):
        last_year = EventFactory(sphere=sphere, name="Weekend 2025")
        saved_design(last_year, created_ago=timedelta(days=400))
        latest_last_year = saved_design(last_year, created_ago=timedelta(days=300))
        current = saved_design(event)
        saved_design(EventFactory(sphere=SphereFactory()))

        response = panel_client.get(designs_url(event))

        assert_response(
            response,
            HTTPStatus.OK,
            json={
                "designs": [
                    listed(event, current, of=event),
                    listed(event, latest_last_year, of=last_year),
                ]
            },
        )

    def test_redirects_a_non_manager(self, authenticated_client, event):
        saved_design(event)

        response = authenticated_client.get(designs_url(event))

        assert_not_a_manager(response)


class TestCoverDesignAsset:
    def test_serves_a_design_image(self, panel_client, event):
        design = saved_design(event)

        response = panel_client.get(asset_url(event, design, 1))

        assert_response(
            response,
            HTTPStatus.OK,
            headers={"Content-Type": "image/png"},
            cache_control={"private", "max-age=3600"},
            content=PNG_BYTES,
        )

    def test_not_found_for_another_sphere_design(self, panel_client, event):
        foreign = saved_design(EventFactory(sphere=SphereFactory()))

        response = panel_client.get(asset_url(event, foreign, 0))

        assert_response_404(response)

    def test_not_found_for_a_missing_image(self, panel_client, event):
        design = saved_design(event)

        response = panel_client.get(asset_url(event, design, 7))

        assert_response_404(response)
