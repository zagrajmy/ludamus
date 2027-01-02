from datetime import UTC, datetime

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from ludamus.links.db.django.models import Session
from ludamus.links.db.django.repositories import SessionRepository
from tests.integration.conftest import PNG_BYTES, SessionFactory

_LONG_AGO = datetime(2020, 1, 1, tzinfo=UTC)


@pytest.mark.parametrize("with_cover", (False, True))
def test_an_edit_moves_the_last_modified_time(with_cover):
    session = SessionFactory()
    Session.objects.filter(pk=session.pk).update(modification_time=_LONG_AGO)
    cover = (
        {"cover_image": SimpleUploadedFile("cover.png", PNG_BYTES, "image/png")}
        if with_cover
        else {}
    )

    SessionRepository.update(session.pk, {"title": "New title", **cover})

    session.refresh_from_db()
    assert session.title == "New title"
    assert session.modification_time > _LONG_AGO
