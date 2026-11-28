"""{% tessera_range %} — a slider whose filled track follows its value."""

from __future__ import annotations

from django.template.loader import render_to_string

from ._registry import register
from ._utils import render_html_attrs

type Attribute = str | float | bool | None

# The browser's own default bounds for <input type="range">.
_DEFAULT_LOW = 0.0
_DEFAULT_HIGH = 100.0


def _number(raw: Attribute, default: float) -> float:
    return default if raw in {None, ""} else float(str(raw))


def _fill(*, low: float, high: float, value: Attribute) -> str:
    if high <= low:
        return "100"
    # NOTE: a slider without a value sits at its midpoint, as the browser puts it.
    at = (low + high) / 2 if value in {None, ""} else float(str(value))
    share = min(max((at - low) / (high - low), 0.0), 1.0)
    return f"{share * 100:g}"


@register.simple_tag
def tessera_range(
    name: str, *, value: Attribute = None, extra_class: str = "", **attrs: Attribute
) -> str:
    """Render a slider that paints its track filled up to its value.

    ``min``, ``max``, ``step``, ``id`` and any other keyword become attributes
    of the ``<input>``; underscores become hyphens (``hx_get`` → ``hx-get``)
    and ``True`` renders the bare attribute. ``extra_class`` is for page
    layout (width, grid placement), never for the slider's look.

    The track starts filled to ``value``; ``src/range.ts`` keeps it filled as
    the slider moves, and a script that sets the value itself calls its
    ``paintRange``.

    Returns:
        HTML string of the slider.

    Usage:
        {% tessera_range name="page" min="1" max=total value=page extra_class="w-40" %}
    """
    fill = _fill(
        low=_number(attrs.get("min"), _DEFAULT_LOW),
        high=_number(attrs.get("max"), _DEFAULT_HIGH),
        value=value,
    )
    return render_to_string(
        "components/range-input.html",
        {
            "attributes": render_html_attrs(attrs),
            "extra_class": extra_class,
            "fill": fill,
            "name": name,
            "value": "" if value is None else value,
        },
    )
