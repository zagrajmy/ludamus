"""Markup that exists only when something fills it."""

from __future__ import annotations

from typing import TYPE_CHECKING

from django import template
from django.utils.html import format_html

if TYPE_CHECKING:
    from django.utils.safestring import SafeString

register = template.Library()


@register.simple_block_tag(end_name="end_when_filled")
def when_filled(content: SafeString, *, tag: str, css_class: str) -> str:
    if not content.strip():
        return ""
    return format_html('<{} class="{}">{}</{}>', tag, css_class, content, tag)
