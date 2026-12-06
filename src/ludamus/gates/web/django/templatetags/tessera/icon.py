"""{% icon %} template tag — unified heroicon rendering with graceful fallback."""

from __future__ import annotations

import logging
from functools import lru_cache
from typing import TYPE_CHECKING

from django.conf import settings
from django.utils.html import escape
from heroicons import IconDoesNotExist
from heroicons.templatetags.heroicons import (
    heroicon_micro,
    heroicon_mini,
    heroicon_outline,
    heroicon_solid,
)

from ._registry import register
from .clsx import clsx

if TYPE_CHECKING:
    from collections.abc import Callable, Hashable, Mapping

logger = logging.getLogger(__name__)

_VARIANT_RENDERERS: dict[str, Callable[..., str]] = {
    "outline": heroicon_outline,
    "solid": heroicon_solid,
    "mini": heroicon_mini,
    "micro": heroicon_micro,
}


@register.simple_tag
def icon(name: str, *, variant: str = "outline", **kwargs: object) -> str:
    """Render a heroicon SVG with graceful fallback in production.

    Returns:
        SVG markup string, or empty string if the icon is missing in production.

    Raises:
        IconDoesNotExist: If the icon name is invalid and ``DEBUG`` is ``True``.
    """
    # NOTE: No `align-middle` here. Preflight already gives every svg
    # `vertical-align: middle` in @layer base, where a caller's `align-*`
    # overrides it; a utility here would tie with the caller's, and the one
    # emitted later in the stylesheet would win whatever the call site said.
    kwargs["class"] = clsx("shrink-0", kwargs.pop("class", None))
    if s := kwargs.pop("style", None):
        kwargs |= {"style": escape(s)}

    try:
        return _render(variant=variant, name=name, kwargs=kwargs)
    except IconDoesNotExist:
        if settings.DEBUG:
            raise
        logger.warning("Icon %r (variant=%s) not found, rendering empty", name, variant)
        return ""


def _render(*, variant: str, name: str, kwargs: Mapping[str, Hashable]) -> str:
    renderer = _VARIANT_RENDERERS[variant]
    # NOTE: 1 and True are equal and hash alike but render differently, so
    # each value's type is part of the key.
    attrs = tuple((key, value, type(value)) for key, value in kwargs.items())
    try:
        hash(attrs)
    except TypeError:
        # NOTE: An unhashable attribute value cannot key the memo.
        return renderer(name, **kwargs)
    return _rendered(variant=variant, name=name, attrs=attrs)


# NOTE: heroicons parses each SVG once but copies and serialises the tree on
# every call, about 50 microseconds an icon, and a page draws dozens of the same few.
# The markup is a pure function of these arguments, so it is kept rather than
# rebuilt. A miss raises instead of being cached, so a missing icon still logs.
@lru_cache(maxsize=1024)
def _rendered(
    *, variant: str, name: str, attrs: tuple[tuple[str, Hashable, type], ...]
) -> str:
    # heroicons already returns a SafeString.
    return _VARIANT_RENDERERS[variant](name, **{key: value for key, value, _ in attrs})
