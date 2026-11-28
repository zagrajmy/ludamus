"""{% tessera_swatch %} — one choice of a radio group shown as a color, or a word."""

from __future__ import annotations

from typing import Literal

from django.utils.html import format_html

from ._registry import register
from ._utils import render_html_attrs

type Attribute = str | float | bool | None

_INPUT_CLASS = "absolute inset-0 cursor-pointer opacity-0"
# NOTE: the chosen color is marked by an outline with a gap, which shows the
# surface behind it whatever that surface is; a ring offset would need its color.
_COLOR_CLASS = (
    "relative cursor-pointer ring-1 ring-inset ring-black/15"
    " has-checked:outline-2 has-checked:outline-offset-2"
    " has-checked:outline-foreground has-focus-visible:ring-[3px]"
    " has-focus-visible:ring-primary"
)
_SHAPE_CLASSES = {
    "round": f"{_COLOR_CLASS} size-8 shrink-0 rounded-full",
    "square": f"{_COLOR_CLASS} aspect-square rounded",
    "word": (
        "relative inline-flex h-8 cursor-pointer select-none items-center"
        " rounded-lg bg-bg-tertiary px-3 text-sm font-medium text-foreground"
        " transition-colors duration-150 hover:bg-border"
        " has-checked:bg-primary-light has-checked:text-primary"
        " has-focus-visible:ring-2 has-focus-visible:ring-primary/50"
        " has-focus-visible:ring-offset-2"
    ),
}


@register.simple_tag
def tessera_swatch(
    value: str,
    *,
    name: str,
    label: str,
    shape: Literal["round", "square", "word"] = "round",
    color: str = "",
    checked: bool = False,
    **attrs: Attribute,
) -> str:
    """Render one radio choice drawn as a color swatch, or as a short word.

    Swatches of one ``name`` form a radio group; the page wraps them in an
    element with ``role="radiogroup"`` and a label. A ``round`` or ``square``
    swatch shows ``color`` and is named by ``label`` (also its tooltip); a
    script may paint the color instead, through the swatch's ``style``. A
    ``word`` shows ``label`` itself, for a choice such as "Auto" beside the
    colors. Other keywords become attributes of the swatch; underscores
    become hyphens.

    Returns:
        HTML string of the swatch.

    Usage:
        {% tessera_swatch "ink" name="color" label=dark color="#1c1917" %}
        {% tessera_swatch "auto" name="color" label=auto shape="word" checked=True %}
    """
    is_word = shape == "word"
    radio = format_html(
        '<input type="radio" name="{}" value="{}"{}{} class="{}">',
        name,
        value,
        "" if is_word else format_html(' aria-label="{}"', label),
        format_html(" {}", "checked") if checked else "",
        _INPUT_CLASS,
    )
    return format_html(
        '<label class="{}"{}{}{}>{}{}</label>',
        _SHAPE_CLASSES.get(shape, _SHAPE_CLASSES["round"]),
        "" if is_word else format_html(' title="{}"', label),
        format_html(' style="background-color: {}"', color) if color else "",
        render_html_attrs(attrs),
        radio,
        label if is_word else "",
    )
