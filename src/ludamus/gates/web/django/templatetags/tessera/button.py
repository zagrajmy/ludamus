"""Button renderer."""

from __future__ import annotations

from typing import TYPE_CHECKING, NamedTuple

from django.utils.html import format_html

from ._utils import render_html_attrs
from .clsx import clsx
from .icon import icon as render_icon

if TYPE_CHECKING:
    from collections.abc import Mapping

    from ._utils import Attribute

SIZE_CLASSES = {
    "sm": "px-3 py-1.5 text-xs gap-1.5 rounded-xl",
    "md": "px-4 py-2 text-sm",
    "lg": "px-6 py-3 text-base",
}
_ICON_SIZE_CLASSES = {"sm": "w-3.5 h-3.5", "md": "w-4 h-4", "lg": "w-5 h-5"}


class _Look(NamedTuple):
    """How one variant draws: its classes, its sizes, and its icon's place."""

    classes: str
    sizes: Mapping[str, str]
    icon_class: str = ""
    # A boxed submit button fills a phone's width unless told otherwise.
    stretches: bool = True


_LOOKS = {
    "primary": _Look("btn btn-primary", SIZE_CLASSES),
    "secondary": _Look("btn btn-secondary", SIZE_CLASSES),
    "danger": _Look("btn btn-danger", SIZE_CLASSES),
    # A quiet action that runs on inside text, such as a hint: underlined words,
    # no box, the size of the text around it. Its icon stays outside the
    # underline.
    "link": _Look(
        classes=(
            "group cursor-pointer whitespace-nowrap rounded-sm text-foreground-muted"
            " transition-colors hover:text-primary focus-visible:outline-2"
            " focus-visible:outline-offset-2 focus-visible:outline-primary"
            " [&_.btn-label]:underline [&_.btn-label]:underline-offset-3"
            " [&_.btn-label]:decoration-foreground-muted/40"
            " group-hover:[&_.btn-label]:decoration-current"
        ),
        sizes={"sm": "text-xs", "md": "text-sm", "lg": "text-base"},
        icon_class="inline align-[-0.2em]",
        stretches=False,
    ),
}
VARIANT_CLASSES = {name: look.classes for name, look in _LOOKS.items()}


def render_button(
    text: str,
    *,
    href: str | None = None,
    button_type: str = "submit",
    variant: str = "primary",
    size: str = "md",
    disabled: bool = False,
    icon: str | None = None,
    full_width_mobile: bool | None = None,
    extra_class: str = "",
    **attrs: Attribute,
) -> str:
    """Render a styled button (``<button>``) or link button (``<a>``).

    When ``href`` is set, renders an ``<a>``. When ``icon`` is set, the
    heroicon is rendered before the text.

    ``full_width_mobile`` controls the ``max-md:w-full`` utility — useful for
    form-submit buttons that should stretch on mobile but rarely desired for
    link buttons in toolbars. Defaults to ``href is None``: form-submit
    buttons stretch, link buttons don't.

    ``extra_class`` is for page layout around the button (``shrink-0``,
    ``ml-auto``), never for its look.

    Extra keyword arguments render as escaped HTML attributes; underscores
    become hyphens and ``True`` renders the bare attribute.

    Returns:
        HTML string of the rendered button.
    """
    look = _LOOKS.get(variant, _LOOKS["primary"])
    if full_width_mobile is None:
        full_width_mobile = href is None and look.stretches
    class_str = clsx(
        look.classes,
        look.sizes.get(size, look.sizes["md"]),
        full_width_mobile and "max-md:w-full",
        disabled and "opacity-50 cursor-not-allowed",
        extra_class,
    )

    icon_class = clsx(
        _ICON_SIZE_CLASSES.get(size, _ICON_SIZE_CLASSES["md"]), look.icon_class
    )
    icon_html = render_icon(icon, **{"class": icon_class}) if icon else ""
    # Span, not a bare text node: a surface can only hide what it can select.
    body = format_html('{}<span class="btn-label">{}</span>', icon_html, text)
    rendered_attrs = render_html_attrs(attrs)

    if href is not None:
        if disabled:
            return format_html(
                '<a class="{}" aria-disabled="true" tabindex="-1"{}>{}</a>',
                class_str,
                rendered_attrs,
                body,
            )
        return format_html(
            '<a href="{}" class="{}"{}>{}</a>', href, class_str, rendered_attrs, body
        )

    if disabled:
        return format_html(
            '<button type="{}" class="{}" disabled{}>{}</button>',
            button_type,
            class_str,
            rendered_attrs,
            body,
        )
    return format_html(
        '<button type="{}" class="{}"{}>{}</button>',
        button_type,
        class_str,
        rendered_attrs,
        body,
    )
