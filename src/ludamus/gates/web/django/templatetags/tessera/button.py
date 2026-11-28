"""Button renderer."""

from __future__ import annotations

from django.utils.html import format_html, format_html_join

from .clsx import clsx
from .icon import icon as render_icon

SIZE_CLASSES = {
    "sm": "px-3 py-1.5 text-xs gap-1.5 rounded-xl",
    "md": "px-4 py-2 text-sm",
    "lg": "px-6 py-3 text-base",
}
_ICON_SIZE_CLASSES = {"sm": "w-3.5 h-3.5", "md": "w-4 h-4", "lg": "w-5 h-5"}
VARIANT_CLASSES = {
    "primary": "btn btn-primary",
    "secondary": "btn btn-secondary",
    "danger": "btn btn-danger",
    # A quiet action that runs on inside text, such as a hint: underlined words,
    # no box. Its icon stays outside the underline.
    "link": (
        "group cursor-pointer whitespace-nowrap rounded-sm text-foreground-muted"
        " transition-colors hover:text-primary focus-visible:outline-2"
        " focus-visible:outline-offset-2 focus-visible:outline-primary"
        " [&_.btn-label]:underline [&_.btn-label]:underline-offset-3"
        " [&_.btn-label]:decoration-foreground-muted/40"
        " group-hover:[&_.btn-label]:decoration-current"
    ),
}
# The link variant takes the size of the text around it, with no padding.
_LINK_SIZE_CLASSES = {"sm": "text-xs", "md": "text-sm", "lg": "text-base"}
_LINK_ICON_CLASS = "inline align-[-0.2em]"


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
    **attrs: str | int | bool | None,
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
    become hyphens.

    Returns:
        HTML string of the rendered button.
    """
    is_link = variant == "link"
    if full_width_mobile is None:
        full_width_mobile = href is None and not is_link
    sizes = _LINK_SIZE_CLASSES if is_link else SIZE_CLASSES
    class_str = clsx(
        VARIANT_CLASSES.get(variant, VARIANT_CLASSES["primary"]),
        sizes.get(size, sizes["md"]),
        full_width_mobile and "max-md:w-full",
        disabled and "opacity-50 cursor-not-allowed",
        extra_class,
    )

    icon_class = clsx(
        _ICON_SIZE_CLASSES.get(size, _ICON_SIZE_CLASSES["md"]),
        is_link and _LINK_ICON_CLASS,
    )
    icon_html = render_icon(icon, **{"class": icon_class}) if icon else ""
    # Span, not a bare text node: a surface can only hide what it can select.
    body = format_html('{}<span class="btn-label">{}</span>', icon_html, text)
    rendered_attrs = format_html_join(
        "",
        ' {}="{}"',
        (
            (name.replace("_", "-"), value)
            for name, value in attrs.items()
            if value is not None and value is not False
        ),
    )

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
