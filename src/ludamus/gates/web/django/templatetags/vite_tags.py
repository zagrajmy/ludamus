"""Vite asset tags: built once per process, deduplicated per request.

A component that renders more than once per page (two dropzones on the event
settings form) would otherwise emit one identical <script> tag per instance.

An asset's tags are a function of its path alone: django-vite parses the
manifest once, when the app loads, and in development points every tag at
the dev server without reading a manifest at all. A page asks for twenty-odd
of them, so they are built on the first request and reused after.
"""

from contextvars import ContextVar
from functools import cache

from django import template
from django.core.signals import request_started
from django.utils.safestring import SafeString
from django_vite.templatetags.django_vite import vite_asset as build_vite_asset
from django_vite.templatetags.django_vite import vite_asset_url, vite_hmr_client

register = template.Library()

RESET_DISPATCH_UID = "vite_tags.reset_emitted"
_emitted: ContextVar[set[str] | None] = ContextVar("vite_assets_emitted", default=None)


def reset_emitted_assets(**_kwargs: object) -> None:
    _emitted.set(set())


request_started.connect(reset_emitted_assets, dispatch_uid=RESET_DISPATCH_UID)

register.simple_tag(vite_asset_url)
register.simple_tag(vite_hmr_client)


@register.simple_tag
@cache
def vite_asset(path: str) -> SafeString:
    """Render the script, stylesheet and preload tags of a Vite entry.

    Returns:
        django-vite's tags for the entry, the same string on every call.
    """
    return SafeString(build_vite_asset(path))


@register.simple_tag
def vite_asset_once(path: str) -> SafeString:
    """Render an asset's tags the first time a request asks for them.

    Returns:
        The asset's tags, or an empty string for a repeat within one request.
    """
    # Outside a request there is no page to dedupe within, and suppressing a
    # tag we cannot prove is already on the page would be the worse failure.
    if (emitted := _emitted.get()) is None:
        return vite_asset(path)
    if path in emitted:
        return SafeString("")
    emitted.add(path)
    return vite_asset(path)
