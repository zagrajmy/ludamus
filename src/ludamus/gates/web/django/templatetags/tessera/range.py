"""{% tessera_range %} — a slider whose filled track follows its value."""

from __future__ import annotations

from django.template.loader import render_to_string

from ._registry import register
from ._utils import render_html_attrs

type Attribute = str | float | bool | None


@register.simple_tag
def tessera_range(
    name: str, *, value: Attribute = None, extra_class: str = "", **attrs: Attribute
) -> str:
    """Render a slider that paints its track filled up to its value.

    ``min``, ``max``, ``step``, ``id`` and any other keyword become attributes
    of the ``<input>``; underscores become hyphens (``hx_get`` → ``hx-get``)
    and ``True`` renders the bare attribute. ``extra_class`` is for page
    layout (width, grid placement), never for the slider's look.

    ``src/range.ts`` fills the track up to the value on load, after an htmx
    swap and as the slider moves; a script that sets the value itself calls
    its ``paintRange``.

    Returns:
        HTML string of the slider.

    Usage:
        {% tessera_range name="page" min="1" max=total value=page extra_class="w-40" %}
    """
    return render_to_string(
        "components/range-input.html",
        {
            "attributes": render_html_attrs(attrs),
            "extra_class": extra_class,
            "name": name,
            "value": "" if value is None else value,
        },
    )
