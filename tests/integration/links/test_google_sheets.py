"""Integration tests for the Google Sheets whole-tab writer.

`google.auth` is mocked at the package boundary (credentials + authorized
session); the writer's own padding, quoting and error mapping run for real.
"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
import requests
from pydantic import BaseModel

from ludamus.links.google_sheets import (
    NOOP_WRITE_REQUEST,
    SHEETS_BATCH_UPDATE_URL,
    SHEETS_META_URL,
    SHEETS_UPDATE_URL,
    GoogleSheetsWriter,
    KonwencikSheetConfig,
    KonwencikSheetExporter,
)
from ludamus.pacts.integrations import CheckOutcome
from ludamus.pacts.sheets import SheetExportError

SECRET = b'{"type": "service_account"}'
CONFIG = KonwencikSheetConfig(spreadsheet_id="sheet-1")
EXPORT_ROWS = [["Creator", "Accreditation type"], ["Alice", "Guest"]]


class _OtherConfig(BaseModel):
    """A config that is not a `KonwencikSheetConfig`."""


def _resp(*, ok: bool, status_code: int = 200, text: str = "") -> MagicMock:
    response = MagicMock()
    response.ok = ok
    response.status_code = status_code
    response.text = text
    return response


def _meta_with_title(title: str = "Form Responses 1") -> MagicMock:
    return MagicMock(
        ok=True, json=lambda: {"sheets": [{"properties": {"title": title}}]}
    )


def _route_get(*, values: list[list[str]], title: str = "Form Responses 1"):
    # The writer first reads spreadsheet metadata (for the tab title), then the
    # tab's values; route each call by URL so call order/count is irrelevant.
    meta = _meta_with_title(title)
    vals = MagicMock(ok=True, json=lambda: {"values": values})

    def get(url: str, **_kwargs: object) -> MagicMock:
        return vals if "/values/" in url else meta

    return get


@pytest.fixture(name="google")
def google_fixture():
    with (
        patch(
            "ludamus.links.google_auth.Credentials.from_service_account_info"
        ) as creds,
        patch("ludamus.links.google_auth.AuthorizedSession") as session_cls,
    ):
        yield SimpleNamespace(creds=creds, session=session_cls.return_value)


class TestGoogleSheetsWriter:
    def test_writes_the_first_tab_in_a_single_request(self, google):
        google.session.get.side_effect = _route_get(
            values=[["x", "y"]] * len(EXPORT_ROWS)
        )
        google.session.put.return_value = _resp(ok=True)

        GoogleSheetsWriter().write_rows(
            secret=SECRET, spreadsheet_id="sheet-1", rows=EXPORT_ROWS
        )

        google.creds.assert_called_once_with(
            {"type": "service_account"},
            scopes=["https://www.googleapis.com/auth/spreadsheets"],
        )
        google.session.get.assert_any_call(
            SHEETS_META_URL.format(sheet_id="sheet-1"), timeout=10
        )
        google.session.post.assert_not_called()
        google.session.put.assert_called_once_with(
            SHEETS_UPDATE_URL.format(
                sheet_id="sheet-1", range="%27Form%20Responses%201%27%21A1"
            ),
            json={"values": EXPORT_ROWS},
            timeout=30,
        )

    def test_pads_a_smaller_export_to_overwrite_the_old_extent(self, google):
        # Previous export: 4 rows x 3 columns. The new 2x2 payload is padded
        # with "" so the single write also blanks the stale row and column.
        google.session.get.side_effect = _route_get(values=[["x", "y", "z"]] * 4)
        google.session.put.return_value = _resp(ok=True)

        GoogleSheetsWriter().write_rows(
            secret=SECRET, spreadsheet_id="sheet-1", rows=EXPORT_ROWS
        )

        google.session.post.assert_not_called()
        google.session.put.assert_called_once_with(
            SHEETS_UPDATE_URL.format(
                sheet_id="sheet-1", range="%27Form%20Responses%201%27%21A1"
            ),
            json={
                "values": [
                    ["Creator", "Accreditation type", ""],
                    ["Alice", "Guest", ""],
                    ["", "", ""],
                    ["", "", ""],
                ]
            },
            timeout=30,
        )

    def test_quotes_tab_title_that_looks_like_a_cell_reference(self, google):
        google.session.get.side_effect = _route_get(values=[], title="A1")
        google.session.put.return_value = _resp(ok=True)

        GoogleSheetsWriter().write_rows(
            secret=SECRET, spreadsheet_id="sheet-1", rows=EXPORT_ROWS
        )

        google.session.put.assert_called_once_with(
            SHEETS_UPDATE_URL.format(sheet_id="sheet-1", range="%27A1%27%21A1"),
            json={"values": EXPORT_ROWS},
            timeout=30,
        )

    def test_quotes_apostrophe_in_tab_title(self, google):
        google.session.get.side_effect = _route_get(values=[], title="It's")
        google.session.put.return_value = _resp(ok=True)

        GoogleSheetsWriter().write_rows(
            secret=SECRET, spreadsheet_id="sheet-1", rows=EXPORT_ROWS
        )

        google.session.put.assert_called_once_with(
            SHEETS_UPDATE_URL.format(sheet_id="sheet-1", range="%27It%27%27s%27%21A1"),
            json={"values": EXPORT_ROWS},
            timeout=30,
        )

    def test_missing_secret_raises_without_any_request(self, google):
        with pytest.raises(
            SheetExportError, match="Connection has no service-account credentials"
        ):
            GoogleSheetsWriter().write_rows(
                secret=b"", spreadsheet_id="sheet-1", rows=EXPORT_ROWS
            )

        google.session.get.assert_not_called()

    def test_invalid_credentials_raise(self, google):
        google.creds.side_effect = ValueError("bad key")

        with pytest.raises(
            SheetExportError, match="Invalid service-account credentials: bad key"
        ):
            GoogleSheetsWriter().write_rows(
                secret=SECRET, spreadsheet_id="sheet-1", rows=EXPORT_ROWS
            )

    def test_key_naming_a_foreign_token_address_is_refused(self, google):
        secret = (
            b'{"type": "service_account",'
            b' "token_uri": "http://169.254.169.254/latest/meta-data"}'
        )

        with pytest.raises(SheetExportError, match="the token address is not Google's"):
            GoogleSheetsWriter().write_rows(
                secret=secret, spreadsheet_id="sheet-1", rows=EXPORT_ROWS
            )

        google.creds.assert_not_called()
        google.session.get.assert_not_called()

    def test_key_naming_googles_token_address_is_used(self, google):
        secret = (
            b'{"type": "service_account",'
            b' "token_uri": "https://oauth2.googleapis.com/token"}'
        )
        google.session.get.side_effect = _route_get(
            values=[["x", "y"]] * len(EXPORT_ROWS)
        )
        google.session.put.return_value = _resp(ok=True)

        GoogleSheetsWriter().write_rows(
            secret=secret, spreadsheet_id="sheet-1", rows=EXPORT_ROWS
        )

        google.session.put.assert_called_once()

    def test_metadata_failure_raises_before_writing(self, google):
        google.session.get.return_value = _resp(ok=False, status_code=403, text="deny")

        with pytest.raises(
            SheetExportError, match="Spreadsheet metadata request failed with 403: deny"
        ):
            GoogleSheetsWriter().write_rows(
                secret=SECRET, spreadsheet_id="sheet-1", rows=EXPORT_ROWS
            )

        google.session.post.assert_not_called()
        google.session.put.assert_not_called()

    def test_spreadsheet_without_tabs_raises(self, google):
        google.session.get.return_value = MagicMock(
            ok=True, json=lambda: {"sheets": []}
        )

        with pytest.raises(
            SheetExportError, match="Spreadsheet has no sheet tab to write into"
        ):
            GoogleSheetsWriter().write_rows(
                secret=SECRET, spreadsheet_id="sheet-1", rows=EXPORT_ROWS
            )

    def test_configured_tab_missing_from_the_spreadsheet_raises(self, google):
        google.session.get.return_value = _meta_with_title("Arkusz1")

        with pytest.raises(
            SheetExportError, match='Spreadsheet has no tab named "harmonogram"'
        ):
            GoogleSheetsWriter().write_rows(
                secret=SECRET,
                spreadsheet_id="sheet-1",
                rows=EXPORT_ROWS,
                tab="harmonogram",
            )

        google.session.put.assert_not_called()

    def test_untitled_tab_raises(self, google):
        google.session.get.return_value = _meta_with_title("")

        with pytest.raises(
            SheetExportError, match="Spreadsheet has no sheet tab to write into"
        ):
            GoogleSheetsWriter().write_rows(
                secret=SECRET, spreadsheet_id="sheet-1", rows=EXPORT_ROWS
            )

    def test_extent_read_failure_raises_before_writing(self, google):
        def get(url: str, **_kwargs: object) -> MagicMock:
            if "/values/" in url:
                return _resp(ok=False, status_code=403, text="deny")
            return _meta_with_title()

        google.session.get.side_effect = get

        with pytest.raises(
            SheetExportError, match="Spreadsheet read request failed with 403: deny"
        ):
            GoogleSheetsWriter().write_rows(
                secret=SECRET, spreadsheet_id="sheet-1", rows=EXPORT_ROWS
            )

        google.session.put.assert_not_called()

    def test_write_failure_raises(self, google):
        google.session.get.side_effect = _route_get(values=[["x"]] * 5)
        google.session.put.return_value = _resp(ok=False, status_code=500, text="boom")

        with pytest.raises(
            SheetExportError, match="Spreadsheet write request failed with 500: boom"
        ):
            GoogleSheetsWriter().write_rows(
                secret=SECRET, spreadsheet_id="sheet-1", rows=EXPORT_ROWS
            )

    def test_request_exception_raises(self, google):
        google.session.get.side_effect = _route_get(values=[])
        google.session.put.side_effect = requests.RequestException("timeout")

        with pytest.raises(
            SheetExportError, match="Spreadsheet write request failed: timeout"
        ):
            GoogleSheetsWriter().write_rows(
                secret=SECRET, spreadsheet_id="sheet-1", rows=EXPORT_ROWS
            )


class TestKonwencikSheetExporterCheck:
    def test_wrong_config_type(self):
        result = KonwencikSheetExporter().check(SECRET, _OtherConfig())

        assert result.outcome == CheckOutcome.AUTH_FAILED
        assert result.hint == "Configuration is not a Konwencik sheet config."

    def test_missing_secret(self):
        result = KonwencikSheetExporter().check(b"", CONFIG)

        assert result.outcome == CheckOutcome.AUTH_FAILED
        assert result.hint == "Connection has no service-account credentials."

    def test_write_probe_is_a_no_op_batch_update(self, google):
        google.session.post.return_value = _resp(ok=True)
        google.session.get.return_value = _meta_with_title("harmonogram")

        result = KonwencikSheetExporter().check(SECRET, CONFIG)

        assert result.outcome == CheckOutcome.OK
        # No hint on the happy path: the template renders a translated
        # "Check passed." and a sentence composed in links/ could not be.
        assert not result.hint
        google.session.post.assert_called_once_with(
            SHEETS_BATCH_UPDATE_URL.format(sheet_id="sheet-1"),
            json={"requests": [NOOP_WRITE_REQUEST]},
            timeout=10,
        )

    def test_viewer_access_is_forbidden_with_the_fix_named(self, google):
        google.session.post.return_value = _resp(ok=False, status_code=403, text="deny")

        result = KonwencikSheetExporter().check(SECRET, CONFIG)

        assert result.outcome == CheckOutcome.FORBIDDEN
        assert "Share the spreadsheet as an editor" in result.hint
        google.session.get.assert_not_called()

    def test_write_probe_failure_short_circuits(self, google):
        google.session.post.return_value = _resp(ok=False, status_code=404, text="gone")

        result = KonwencikSheetExporter().check(SECRET, CONFIG)

        assert result.outcome == CheckOutcome.NOT_FOUND
        google.session.get.assert_not_called()

    def test_missing_tab_is_reported_with_the_tabs_found(self, google):
        google.session.post.return_value = _resp(ok=True)
        google.session.get.return_value = _meta_with_title("Arkusz1")

        result = KonwencikSheetExporter().check(SECRET, CONFIG)

        assert result.outcome == CheckOutcome.NOT_FOUND
        assert result.hint == (
            'Spreadsheet has no tab named "harmonogram". Tabs found: Arkusz1.'
        )

    def test_metadata_failure_after_a_passing_write_probe(self, google):
        google.session.post.return_value = _resp(ok=True)
        google.session.get.return_value = _resp(ok=False, status_code=500, text="boom")

        result = KonwencikSheetExporter().check(SECRET, CONFIG)

        assert result.outcome == CheckOutcome.AUTH_FAILED
        assert result.hint == "Spreadsheet metadata request failed with 500: boom"

    def test_a_blank_tab_checks_out_against_the_first_one(self, google):
        # `write_rows(tab="")` writes the first tab, so a blank tab is a
        # working configuration and the check has to agree with the writer.
        google.session.post.return_value = _resp(ok=True)
        google.session.get.return_value = _meta_with_title("Arkusz1")

        result = KonwencikSheetExporter().check(
            SECRET, KonwencikSheetConfig(spreadsheet_id="sheet-1", tab="")
        )

        assert result.outcome == CheckOutcome.OK

    def test_a_blank_tab_on_a_spreadsheet_with_no_tabs_is_not_found(self, google):
        google.session.post.return_value = _resp(ok=True)
        google.session.get.return_value = MagicMock(
            ok=True, json=lambda: {"sheets": []}
        )

        result = KonwencikSheetExporter().check(
            SECRET, KonwencikSheetConfig(spreadsheet_id="sheet-1", tab="")
        )

        assert result.outcome == CheckOutcome.NOT_FOUND
        assert result.hint == (
            "Spreadsheet has no sheet tab to write into. Tabs found: none."
        )

    def test_metadata_request_exception(self, google):
        google.session.post.return_value = _resp(ok=True)
        google.session.get.side_effect = requests.RequestException("timeout")

        result = KonwencikSheetExporter().check(SECRET, CONFIG)

        assert result.outcome == CheckOutcome.AUTH_FAILED
        assert result.hint == "Spreadsheet metadata request failed: timeout"
