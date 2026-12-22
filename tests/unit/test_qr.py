from ludamus.gates.web.django.qr import qr_svg


def test_renders_inline_svg_with_the_requested_colour_and_declaration():
    with_declaration = qr_svg("https://example.test/s/CODE1")
    bare = qr_svg("https://example.test/s/CODE1", dark="#123456", xmldecl=False)

    assert with_declaration.startswith("<?xml")
    assert "<svg" in with_declaration
    assert 'width="132" height="132"' in with_declaration
    assert "#111827" in with_declaration
    assert bare.startswith("<svg")
    assert "#123456" in bare


def test_a_short_ticket_code_is_a_full_qr_code_phone_cameras_read():
    # NOTE: a ten-character code fits a Micro QR, which phone camera apps do not
    # read. A full QR code is 21 modules plus a 4-module quiet zone on each side.
    svg = qr_svg("WKND2E2EAA", scale=1)

    assert 'width="29" height="29"' in svg
