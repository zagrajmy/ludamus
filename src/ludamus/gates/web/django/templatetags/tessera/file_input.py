"""File input (dropzone) renderer."""

from __future__ import annotations

from typing import TYPE_CHECKING

from django.forms import ImageField
from django.template.loader import render_to_string
from django.utils.html import format_html

from ludamus.gates.web.django.forms import CoverDropzoneInput
from ludamus.pacts.images import StoredFile

from .cover_designer import render_cover_designer, render_cover_designer_link
from .errors import help_text_id, render_help_text
from .inplace import INPLACE_DROPZONE_LOOK

if TYPE_CHECKING:
    from django.forms import BoundField


def _initial_url_and_name(initial: object) -> tuple[str | None, str]:
    if isinstance(initial, StoredFile):
        return initial.url, initial.original_name
    return None, ""


def _render_avatar_dropzone(field: BoundField) -> str:
    initial_url, initial_name = _initial_url_and_name(field.value())
    return render_to_string(
        "components/avatar-dropzone.html",
        {
            "name": field.html_name,
            "id": field.id_for_label,
            "label": field.label,
            "accept": field.field.widget.attrs.get("accept") or "image/*",
            "action": field.field.widget.attrs.get("data-action", ""),
            "has_errors": bool(field.errors),
            "errors": field.errors,
            "initial_url": initial_url,
            "initial_name": initial_name,
            "dropzone_state": "image" if initial_url else "empty",
        },
    )


def _render_designer(field: BoundField) -> str:
    widget = field.field.widget
    if not isinstance(widget, CoverDropzoneInput):
        return ""
    return render_cover_designer(
        field.id_for_label, designs=widget.designs, crop=widget.crop or "top-and-bottom"
    )


def render_cover_heading_field(
    title: BoundField,
    cover: BoundField,
    *,
    close_for: str = "",
    autofocus: bool = False,
) -> str:
    """Render a session's title and cover as the cover heading they edit.

    Returns:
        HTML string of the heading, then the cover's hint and designer.
    """
    initial_url, initial_name = _initial_url_and_name(cover.value())
    heading = render_to_string(
        "components/cover-heading-field.html",
        {
            "title": title,
            "title_max_length": getattr(title.field, "max_length", None),
            "cover": cover,
            "accept": cover.field.widget.attrs.get("accept") or "image/*",
            "initial_url": initial_url,
            "initial_name": initial_name,
            "designer_link": (
                render_cover_designer_link(cover.id_for_label)
                if isinstance(cover.field.widget, CoverDropzoneInput)
                else ""
            ),
            "close_for": close_for,
            "autofocus": autofocus,
        },
    )
    return format_html("{}\n{}", heading, _render_designer(cover))


def render_file_input(field: BoundField, *, inplace: bool = False) -> str:
    """Render a styled drag-and-drop file input.

    ``inplace`` draws it as the cover strip a session card shows while empty,
    and at the upload's 16:9 with its crop guide once an image is picked. A
    widget with ``designer`` set also gets the cover designer's dialog; its
    link goes in the hint, see `render_file_help`.

    Returns:
        HTML string of the dropzone element.
    """
    attrs = field.field.widget.attrs
    if getattr(field.field.widget, "shape", "frame") == "avatar":
        return _render_avatar_dropzone(field)
    is_image = isinstance(field.field, ImageField)
    accept = attrs.get("accept") or ("image/*" if is_image else "")
    initial_url, initial_name = _initial_url_and_name(field.value())
    if accept and not is_image:
        is_image = all(t.strip().startswith("image/") for t in accept.split(","))
    dropzone_state = ("image" if is_image else "file") if initial_url else "empty"
    dropzone = render_to_string(
        "components/file-dropzone.html",
        {
            "name": field.html_name,
            "id": field.id_for_label,
            "label": field.label,
            "required": field.field.required,
            "accept": accept,
            "has_errors": bool(field.errors),
            "errors": field.errors,
            "initial_url": initial_url,
            "initial_name": initial_name,
            "dropzone_state": dropzone_state,
            "contain": getattr(field.field.widget, "fit", "cover") == "contain",
            "crop": getattr(field.field.widget, "crop", None),
            "multiple": getattr(field.field.widget, "allow_multiple_selected", False),
            "inplace_class": INPLACE_DROPZONE_LOOK if inplace else "",
        },
    )
    if not (designer := _render_designer(field)):
        return dropzone
    return format_html("{}\n{}", dropzone, designer)


def render_file_help(field: BoundField) -> str:
    """Render a file field's hint, ending with the cover designer's link if any.

    The hint keeps its own id, so the input's description stays the hint alone.

    Returns:
        HTML string of the hint paragraph, or empty string if there is nothing to say.
    """
    if not isinstance(field.field.widget, CoverDropzoneInput):
        return render_help_text(field)
    link = render_cover_designer_link(field.id_for_label)
    if not field.help_text or field.errors:
        return format_html('<p class="mt-1 text-xs">{}</p>', link)
    help_id = help_text_id(field)
    return format_html(
        '<p class="mt-1 text-xs text-foreground-muted"><span{}>{}</span> {}</p>',
        format_html(' id="{}"', help_id) if help_id else "",
        field.help_text,
        link,
    )
