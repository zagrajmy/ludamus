"""Tests for tessera design-system component tags."""

import re
from unittest.mock import patch

import pytest
from django.template import Context, Template, TemplateSyntaxError
from heroicons import IconDoesNotExist

from ludamus.gates.web.django.templatetags.tessera.button import (
    SIZE_CLASSES,
    VARIANT_CLASSES,
)


class TestIcon:
    def test_renders_outline_by_default(self) -> None:
        tpl = Template('{% load tessera %}{% icon "user" %}')
        html = tpl.render(Context())
        assert "<svg" in html
        assert "shrink-0" in html

    def test_renders_solid_variant(self) -> None:
        tpl = Template('{% load tessera %}{% icon "user" variant="solid" %}')
        html = tpl.render(Context())
        assert "<svg" in html

    def test_renders_mini_variant(self) -> None:
        tpl = Template('{% load tessera %}{% icon "user" variant="mini" %}')
        html = tpl.render(Context())
        assert "<svg" in html

    def test_passes_class_kwarg(self) -> None:
        tpl = Template('{% load tessera %}{% icon "user" class="w-5 h-5" %}')
        html = tpl.render(Context())
        assert "w-5 h-5" in html
        assert "shrink-0" in html

    def test_passes_style_kwarg(self) -> None:
        tpl = Template('{% load tessera %}{% icon "clock" style="color: var(--x)" %}')
        html = tpl.render(Context())
        assert "color: var(--x)" in html

    def test_escapes_xss_in_style_kwarg(self) -> None:
        tpl = Template('{% load tessera %}{% icon "clock" style=bad_style %}')
        html = tpl.render(Context({"bad_style": '" onload="alert(1)'}))
        assert 'onload="alert(1)"' not in html
        assert "&quot;" in html or "&amp;quot;" in html

    def test_equal_attribute_values_of_different_types_render_apart(self) -> None:
        tpl = Template(
            '{% load tessera %}{% icon "user" data_n=one %}|'
            '{% icon "user" data_n=yes %}'
        )
        number, boolean = tpl.render(Context({"one": 1, "yes": True})).split("|")
        assert 'data-n="1"' in number
        assert 'data-n="True"' in boolean

    @patch("ludamus.gates.web.django.templatetags.tessera.icon.settings")
    def test_missing_icon_raises_in_debug(self, mock_settings: object) -> None:
        mock_settings.DEBUG = True  # type: ignore[attr-defined]
        tpl = Template('{% load tessera %}{% icon "nonexistent-icon-xyz" %}')
        with pytest.raises(IconDoesNotExist):
            tpl.render(Context())

    @patch("ludamus.gates.web.django.templatetags.tessera.icon.settings")
    def test_missing_icon_returns_empty_in_prod(self, mock_settings: object) -> None:
        mock_settings.DEBUG = False  # type: ignore[attr-defined]
        tpl = Template('{% load tessera %}{% icon "nonexistent-icon-xyz" %}')
        html = tpl.render(Context())
        assert not html.strip()


class TestCopyChip:
    @staticmethod
    def _render(text: str = "@ada") -> str:
        tpl = Template(
            "{% load tessera %}"
            "{% tessera_copy_chip handle label='Copy' copied_label='Copied!' %}"
        )
        return tpl.render(Context({"handle": text}))

    def test_renders_declarative_copy_markup(self) -> None:
        html = self._render()
        assert 'data-copy="@ada"' in html
        assert 'data-copied-label="Copied!"' in html
        assert "<svg" in html
        assert "onclick" not in html

    def test_labels_default_without_being_passed(self) -> None:
        tpl = Template("{% load tessera %}{% tessera_copy_chip '@ada' %}")
        html = tpl.render(Context())
        assert 'data-copied-label="Copied!"' in html
        assert 'title="Copy to clipboard"' in html

    def test_confirmation_is_a_live_region(self) -> None:
        html = self._render()
        assert "data-copy-popover" in html
        assert 'role="status"' in html
        assert 'aria-live="polite"' in html

    def test_copied_text_is_the_visible_clickable_label(self) -> None:
        html = self._render()
        assert "<button" in html
        assert ">@ada</code>" in html
        assert '<span class="sr-only">Copy</span>' in html

    def test_uses_icon_button_style(self) -> None:
        html = self._render()
        assert "icon-btn" in html
        assert 'title="Copy"' in html

    def test_popover_never_resizes_the_button(self) -> None:
        html = self._render()
        assert "absolute" in html
        assert "pointer-events-none" in html

    def test_escapes_xss_in_copy_text(self) -> None:
        html = self._render('"><script>alert(1)</script>')
        assert "<script>" not in html


class TestCopyPopover:
    def test_renders_live_region_hook(self) -> None:
        tpl = Template("{% load tessera %}{% tessera_copy_popover %}")
        html = tpl.render(Context())
        assert "data-copy-popover" in html
        assert 'role="status"' in html
        assert "pointer-events-none" in html


class TestCopyBlock:
    def test_button_variant_by_default(self) -> None:
        tpl = Template(
            "{% load tessera %}{% tessera_copy url %}Copy link{% end_tessera_copy %}"
        )
        html = tpl.render(Context({"url": "https://x.test/e/1/"}))
        assert 'data-copy="https://x.test/e/1/"' in html
        assert 'data-copied-label="Copied!"' in html
        assert "btn btn-secondary" in html
        assert "Copy link" in html
        assert "data-copy-popover" in html
        assert "data-copy-origin" not in html

    def test_menu_item_variant_with_extra_layout_class(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tessera_copy url variant="menu-item" class="rounded-t-lg" %}'
            "Copy link{% end_tessera_copy %}"
        )
        html = tpl.render(Context({"url": "/e/1/"}))
        assert "hover:bg-bg-tertiary" in html
        assert "rounded-t-lg" in html
        assert "btn btn-secondary" not in html

    def test_origin_relative_paths_are_marked(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            "{% tessera_copy path origin=True %}Copy{% end_tessera_copy %}"
        )
        html = tpl.render(Context({"path": "/e/abc/"}))
        assert "data-copy-origin" in html

    def test_escapes_xss_in_payload(self) -> None:
        tpl = Template(
            "{% load tessera %}{% tessera_copy bad %}Copy{% end_tessera_copy %}"
        )
        html = tpl.render(Context({"bad": '"><script>alert(1)</script>'}))
        assert "<script>alert" not in html

    def test_multiline_payload_survives_the_attribute(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            "{% copy_lines 'Title' 'Room 5' as payload %}"
            "{% tessera_copy payload %}Copy details{% end_tessera_copy %}"
        )
        html = tpl.render(Context())
        assert 'data-copy="Title\nRoom 5"' in html

    def test_copied_label_override(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            "{% tessera_copy url copied_label='Got it' %}Copy{% end_tessera_copy %}"
        )
        html = tpl.render(Context({"url": "/e/1/"}))
        assert 'data-copied-label="Got it"' in html

    def test_unknown_kwargs_raise_instead_of_vanishing(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            "{% tessera_copy url copied_lable='typo' %}Copy{% end_tessera_copy %}"
        )
        with pytest.raises(TemplateSyntaxError, match="copied_lable"):
            tpl.render(Context({"url": "/e/1/"}))

    def test_unknown_variant_raises(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tessera_copy url variant="menu_item" %}Copy{% end_tessera_copy %}'
        )
        with pytest.raises(TemplateSyntaxError, match="menu_item"):
            tpl.render(Context({"url": "/e/1/"}))


class TestCopyLines:
    def test_joins_parts_and_skips_empties(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            "{% copy_lines 'Title' game 'Somewhere' as payload %}{{ payload }}"
        )
        html = tpl.render(Context({"game": ""}))
        assert "Title\nSomewhere" in html


class TestSelect:
    def test_renders_select_with_options(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% select id="color" name="color" %}'
            '<option value="r">Red</option>'
            "{% end_select %}"
        )
        html = tpl.render(Context())
        assert "<select" in html
        assert 'id="color"' in html
        assert 'name="color"' in html
        assert "<option" in html
        assert "Red" in html
        assert "</select>" in html

    def test_applies_ds_classes(self) -> None:
        tpl = Template('{% load tessera %}{% select name="x" %}{% end_select %}')
        html = tpl.render(Context())
        assert "rounded-lg" in html
        assert "border-border" in html
        assert "bg-bg-secondary" in html

    def test_required_attribute(self) -> None:
        tpl = Template(
            '{% load tessera %}{% select name="x" required=True %}{% end_select %}'
        )
        html = tpl.render(Context())
        assert "required" in html

    def test_multiple_attribute(self) -> None:
        tpl = Template(
            '{% load tessera %}{% select name="x" multiple=True %}{% end_select %}'
        )
        html = tpl.render(Context())
        assert "multiple" in html

    def test_forwards_arbitrary_attributes(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% select id="m" name="x" onchange="this.form.submit()" '
            'aria_label="Material" data_role="picker" %}{% end_select %}'
        )
        html = tpl.render(Context())
        assert 'onchange="this.form.submit()"' in html
        assert 'aria-label="Material"' in html
        assert 'data-role="picker"' in html

    def test_disabled_attribute(self) -> None:
        tpl = Template(
            '{% load tessera %}{% select name="x" disabled=True %}{% end_select %}'
        )
        html = tpl.render(Context())
        assert re.search(r"\sdisabled(?=[\s>])", html)

    def test_skips_falsy_attributes(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% select name="x" required=False data_role="" %}{% end_select %}'
        )
        html = tpl.render(Context())
        assert "required" not in html
        assert "data-role" not in html

    def test_extra_class(self) -> None:
        tpl = Template(
            '{% load tessera %}{% select name="x" class="mt-4" %}{% end_select %}'
        )
        html = tpl.render(Context())
        assert "mt-4" in html

    def test_options_from_context(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% select name="x" %}'
            "{% for opt in options %}"
            '<option value="{{ opt.0 }}">{{ opt.1 }}</option>'
            "{% endfor %}"
            "{% end_select %}"
        )
        html = tpl.render(Context({"options": [("a", "Alpha"), ("b", "Beta")]}))
        assert 'value="a"' in html
        assert "Alpha" in html
        assert 'value="b"' in html

    def test_escapes_xss_in_slot_content(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% select name="x" %}'
            '<option value="{{ val }}">{{ label }}</option>'
            "{% end_select %}"
        )
        html = tpl.render(
            Context({"val": '"><script>alert(1)</script>', "label": "<b>bad</b>"})
        )
        assert "<script>" not in html
        assert "&lt;script&gt;" in html or "&#x27;" in html


class TestCombobox:
    @pytest.mark.parametrize("multiple", (True, False))
    def test_multiple_is_a_boolean_on_the_native_select(
        self, *, multiple: bool
    ) -> None:
        tpl = Template(
            '{% load tessera %}{% tessera_combobox id="fruit" multiple=multiple %}'
            '<option value="a">Apple</option>{% end_tessera_combobox %}'
        )
        html = tpl.render(Context({"multiple": multiple}))
        select = re.search(r"<select\b[^>]*>", html)
        assert select is not None
        assert bool(re.search(r"\bmultiple(?:[\s=>])", select.group())) is multiple
        assert ('aria-multiselectable="true"' in html) is multiple

    def test_the_hidden_input_posts_under_the_given_name(self) -> None:
        # The upgraded control is what a form submits, and it takes its name
        # from this attribute. Empty here means the field silently never posts.
        tpl = Template(
            "{% load tessera %}"
            '{% tessera_combobox id="host" name="host" %}'
            '<option value="ada">Ada</option>'
            "{% end_tessera_combobox %}"
        )
        html = tpl.render(Context())
        assert 'data-combobox-name="host"' in html
        # The scriptless <select> posts the same field, so it needs it too;
        # only ever one of the two exists.
        assert 'name="host"' in html

    def test_a_combobox_driving_no_form_needs_no_name(self) -> None:
        # The event page's host filter is one: it moves client-side state and
        # posts nothing, so a missing name is a valid shape, not a wiring bug.
        tpl = Template(
            "{% load tessera %}"
            '{% tessera_combobox id="host-filter" %}'
            '<option value="ada">Ada</option>'
            "{% end_tessera_combobox %}"
        )
        assert 'data-combobox-name=""' in tpl.render(Context())

    def test_renders_select_and_shell(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tessera_combobox id="host" name="host" %}'
            '<option value="ada">Ada</option>'
            "{% end_tessera_combobox %}"
        )
        html = tpl.render(Context())
        assert "<select" in html
        assert 'id="host"' in html
        assert "Ada" in html
        assert "data-combobox" in html
        assert "data-combobox-shell" in html

    def test_input_carries_the_combobox_aria_contract(self) -> None:
        tpl = Template(
            '{% load tessera %}{% tessera_combobox id="host" name="host" %}'
            "{% end_tessera_combobox %}"
        )
        html = tpl.render(Context())
        assert 'role="combobox"' in html
        assert 'aria-autocomplete="list"' in html
        assert 'aria-expanded="false"' in html
        assert 'id="host-input"' in html
        assert 'role="listbox"' in html
        assert 'id="host-listbox"' in html
        # The pattern asks for aria-controls only while the popup shows, so
        # the script adds it on open and takes it away on close.
        assert "aria-controls" not in html

    def test_option_row_template_carries_the_option_role(self) -> None:
        tpl = Template(
            '{% load tessera %}{% tessera_combobox id="host" name="host" %}'
            "{% end_tessera_combobox %}"
        )
        html = tpl.render(Context())
        assert "<template" in html
        assert 'role="option"' in html

    def test_scriptless_chips_select_names_the_same_error_as_the_input(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tessera_combobox id="tags" name="tags" multiple=True chips=True'
            ' described_by="tags-errors" %}'
            '<option value="1">Mörk Borg</option>{% end_tessera_combobox %}'
        )
        html = tpl.render(Context())
        select = re.search(r"<select[^>]*>", html)
        text_input = re.search(r'<input type="text"[^>]*>', html)
        assert select
        assert text_input
        assert 'aria-describedby="tags-errors"' in select.group()
        assert 'aria-describedby="tags-errors"' in text_input.group()

    def test_chips_without_a_description_point_nowhere(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tessera_combobox id="tags" name="tags" multiple=True chips=True %}'
            '<option value="1">Mörk Borg</option>{% end_tessera_combobox %}'
        )
        assert "aria-describedby" not in tpl.render(Context())

    def test_empty_state_is_visual_only(self) -> None:
        # The spoken copy goes to a live region combobox.ts keeps on the body:
        # one inside this popup would be display:none until it opened, and a
        # hidden live region announces nothing.
        tpl = Template(
            '{% load tessera %}{% tessera_combobox id="host" name="host" %}'
            "{% end_tessera_combobox %}"
        )
        html = tpl.render(Context())
        assert "data-combobox-empty" in html
        assert 'aria-hidden="true"' in html
        assert "aria-live" not in html

    def test_toggle_is_out_of_the_tab_sequence(self) -> None:
        tpl = Template(
            '{% load tessera %}{% tessera_combobox id="host" name="host" %}'
            "{% end_tessera_combobox %}"
        )
        html = tpl.render(Context())
        assert 'tabindex="-1"' in html

    def test_copy_is_overridable(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tessera_combobox id="host" name="host" placeholder="Find a host" '
            'empty_text="No hosts" toggle_label="Open hosts" %}'
            "{% end_tessera_combobox %}"
        )
        html = tpl.render(Context())
        assert 'placeholder="Find a host"' in html
        assert "No hosts" in html
        assert 'aria-label="Open hosts"' in html

    def test_class_lands_on_both_controls(self) -> None:
        tpl = Template(
            '{% load tessera %}{% tessera_combobox id="host" name="host" '
            'class="filter-input" %}{% end_tessera_combobox %}'
        )
        html = tpl.render(Context())
        # The select and the input it is upgraded into.
        controls = 2
        assert html.count("filter-input") == controls

    def test_forwards_arbitrary_attributes_to_the_select(self) -> None:
        tpl = Template(
            '{% load tessera %}{% tessera_combobox id="host" name="host" '
            'required=True data_category="who" %}{% end_tessera_combobox %}'
        )
        html = tpl.render(Context())
        assert "required" in html
        assert 'data-category="who"' in html


class TestTabs:
    def test_renders_tabs_nav(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tabs %}{% tab "a" href="/a/" active=True %}A{% end_tab %}{% end_tabs %}'
        )
        html = tpl.render(Context())
        assert '<nav class="tab-nav flex items-end gap-1"' in html
        assert "</nav>" in html
        assert 'aria-selected="true"' in html
        assert 'data-tab="a"' in html
        assert 'href="/a/"' in html
        assert "A" in html

    def test_inactive_tab(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tabs %}{% tab "b" href="/b/" %}B{% end_tab %}{% end_tabs %}'
        )
        html = tpl.render(Context())
        assert 'aria-selected="false"' in html
        assert 'class="tab-nav-link ' in html

    def test_active_tab_uses_shared_link_class(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tabs %}{% tab "a" href="/a/" active=True %}A{% end_tab %}{% end_tabs %}'
        )
        html = tpl.render(Context())
        assert 'class="tab-nav-link ' in html
        assert "aria-selected:bg-bg-secondary" in html

    def test_active_tab_from_context(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tabs %}{% tab "a" href="/a/" %}A{% end_tab %}'
            '{% tab "b" href="/b/" %}B{% end_tab %}'
            "{% end_tabs %}"
        )
        html = tpl.render(Context({"active_tab": "b"}))
        assert 'aria-selected="false"' in html.split('href="/a/"')[1][:120]
        assert 'aria-selected="true"' in html.split('href="/b/"')[1][:120]

    def test_tab_with_icon(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tabs %}{% tab "a" icon="user" href="/a/" %}A{% end_tab %}{% end_tabs %}'
        )
        html = tpl.render(Context())
        assert "<svg" in html

    def test_tabs_extra_class(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tabs class="px-6 pt-4" %}'
            '{% tab "a" href="/" %}A{% end_tab %}'
            "{% end_tabs %}"
        )
        html = tpl.render(Context())
        assert "px-6 pt-4" in html

    def test_tab_href_from_context(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tabs %}{% tab "a" href=my_url %}A{% end_tab %}{% end_tabs %}'
        )
        html = tpl.render(Context({"my_url": "/dynamic/"}))
        assert 'href="/dynamic/"' in html

    def test_tab_escapes_href(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tabs %}{% tab "a" href=bad_url %}A{% end_tab %}{% end_tabs %}'
        )
        html = tpl.render(Context({"bad_url": '"><script>alert(1)</script>'}))
        assert "<script>" not in html

    def test_tab_missing_key_raises(self) -> None:
        with pytest.raises(TemplateSyntaxError, match="requires at least a key"):
            Template(
                "{% load tessera %}{% tabs %}{% tab %}X{% end_tab %}{% end_tabs %}"
            )


class TestTabShellBody:
    def test_renders_wrapper_with_content(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tab_shell_body class="space-y-4" %}Hello{% end_tab_shell_body %}'
        )
        html = tpl.render(Context())
        assert "bg-bg-secondary" in html
        assert "space-y-4" in html
        assert "Hello" in html

    def test_include_with_body_partial(self) -> None:
        tpl = Template(
            '{% include "components/tab-shell-body.html"'
            ' with body_partial="components/design/_tab_shell_body.html" %}'
        )
        html = tpl.render(Context())
        assert "bg-bg-secondary" in html
        assert "Tab shell body" in html

    def test_tab_shell_renders_one_valid_component_boundary(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tab_shell "components/design/_tab_shell_tabs.html" %}'
            "{% tab_shell_body %}Hello{% end_tab_shell_body %}"
            "{% end_tab_shell %}"
        )
        html = tpl.render(Context())
        assert "overflow-hidden rounded-2xl border border-border" in html
        assert "Personal" in html
        assert "Hello" in html

    def test_tab_shell_requires_closing_tag(self) -> None:
        with pytest.raises(TemplateSyntaxError):
            Template(
                "{% load tessera %}"
                '{% tab_shell "components/design/_tab_shell_tabs.html" %}'
            )


class TestBottomSheet:
    def test_renders_every_hook_the_script_needs(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% bottom_sheet id="s" title=title close_url="/back/" open=True %}'
            "Hello"
            "{% end_bottom_sheet %}"
        )
        html = tpl.render(Context({"title": "<b>Section</b>"}))
        for hook in (
            "data-bottom-sheet\n",
            'data-height="half"',
            "data-open",
            'aria-labelledby="s-title"',
            "data-bottom-sheet-handle",
            '<h2 id="s-title"',
            "data-bottom-sheet-title>&lt;b&gt;Section&lt;/b&gt;</h2>",
            'href="/back/"',
            "data-bottom-sheet-close",
            "data-bottom-sheet-backdrop",
            "Hello",
        ):
            assert hook in html

    def test_requires_title_and_close_url(self) -> None:
        with pytest.raises(TemplateSyntaxError, match="requires title, close_url"):
            Template(
                '{% load tessera %}{% bottom_sheet id="s" %}{% end_bottom_sheet %}'
            )


ICON_TOGGLE_ICONS = 2
SWITCHER_SEGMENTS = 3


class TestIconButton:
    def _render(self, extra: str = "") -> str:
        tpl = Template(
            "{% load tessera %}"
            '{% tessera_icon_button icon="x-mark" label="Close filters" '
            + extra
            + " %}"
        )
        return tpl.render(Context())

    def test_renders_a_button_carrying_the_icon(self) -> None:
        html = self._render()
        assert html.startswith('<button type="button"')
        assert "<svg" in html

    def test_names_the_button_for_screen_readers(self) -> None:
        # The icon is decorative precisely because the label carries the name.
        html = self._render()
        assert 'aria-label="Close filters"' in html
        assert 'aria-hidden="true"' in html

    def test_refuses_to_render_without_a_label(self) -> None:
        # A button whose only content is an icon and which has no label is a
        # button no screen reader can announce, so it must not render at all.
        tpl = Template(
            '{% load tessera %}{% tessera_icon_button icon="x-mark" label="" %}'
        )
        with pytest.raises(ValueError, match="its icon is not a name"):
            tpl.render(Context())

    def test_forwards_extra_attrs_as_hyphenated(self) -> None:
        assert 'id="filter-close"' in self._render('id="filter-close"')
        assert 'data-close="1"' in self._render('data_close="1"')

    def test_is_not_styled_as_a_text_button(self) -> None:
        # Its own primitive, not a btn variant: a filled pill would compete
        # with the content it sits on top of.
        html = self._render()
        assert "btn" not in html
        assert "bg-transparent" in html

    def test_size_scales_padding_and_icon(self) -> None:
        assert "p-1.5" in self._render('size="sm"')
        assert "w-4 h-4" in self._render('size="sm"')
        assert "p-2" in self._render()

    def test_disabled_marks_the_button_disabled(self) -> None:
        assert " disabled" in self._render("disabled=True")


class TestIconToggle:
    def _render(self, extra: str = "") -> str:
        tpl = Template(
            "{% load tessera %}"
            '{% tessera_icon_toggle on_icon="speaker-wave" off_icon="speaker-x-mark" '
            'label="Toggle sound" ' + extra + " %}"
        )
        return tpl.render(Context())

    def test_renders_hidden_checkbox_in_label(self) -> None:
        html = self._render()
        assert html.startswith("<label")
        assert 'type="checkbox"' in html
        assert 'class="peer sr-only"' in html
        assert "rounded-full" in html

    def test_defaults_to_unchecked(self) -> None:
        assert " checked" not in self._render()

    def test_checked_sets_checked_attr(self) -> None:
        assert " checked" in self._render("checked=True")

    def test_renders_accessible_label(self) -> None:
        html = self._render()
        assert '<span class="sr-only">Toggle sound</span>' in html

    def test_swaps_icons_by_checked_state(self) -> None:
        html = self._render()
        assert "peer-checked:block" in html
        assert "peer-checked:hidden" in html
        assert html.count("<svg") == ICON_TOGGLE_ICONS

    def test_checked_state_is_not_primary(self) -> None:
        assert "primary" not in self._render("checked=True").replace(
            "outline-primary", ""
        )

    def test_renders_title(self) -> None:
        assert 'title="Interface sound"' in self._render('title="Interface sound"')

    def test_boolean_data_attr_is_bare(self) -> None:
        html = self._render("data_sound_toggle=True")
        assert "data-sound-toggle" in html
        assert 'data-sound-toggle="' not in html

    def test_valued_data_attr(self) -> None:
        assert 'data-role="switch"' in self._render('data_role="switch"')

    def test_skips_falsy_data_attr(self) -> None:
        html = self._render("data_role=False")
        assert "data-role" not in html

    def test_rejects_non_data_attr(self) -> None:
        with pytest.raises(ValueError, match="only accepts data_"):
            self._render('class="leak"')

    def test_escapes_data_attr_value(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tessera_icon_toggle on_icon="speaker-wave" off_icon="speaker-x-mark" '
            "label=lbl data_role=bad %}"
        )
        html = tpl.render(Context({"lbl": "x", "bad": '"><script>alert(1)</script>'}))
        assert "<script>alert(1)" not in html


class TestCheckboxToggle:
    def _render(self, extra: str = "") -> str:
        tpl = Template(
            "{% load tessera %}"
            '{% tessera_checkbox_toggle id="hide-ended" label="Hide ended" '
            + extra
            + " %}"
        )
        return tpl.render(Context())

    def test_renders_visible_checkbox_in_label(self) -> None:
        html = self._render().strip()
        assert html.startswith("<label")
        assert 'type="checkbox"' in html
        assert 'id="hide-ended"' in html
        assert "sr-only" not in html
        assert "Hide ended" in html
        assert " checked" not in html

    def test_checked_and_named_when_asked(self) -> None:
        html = self._render('name="flags" value="ended" checked=True')
        assert 'name="flags"' in html
        assert 'value="ended"' in html
        assert " checked" in html

    def test_submits_nothing_without_a_name(self) -> None:
        assert "name=" not in self._render()

    def test_escapes_label(self) -> None:
        tpl = Template("{% load tessera %}{% tessera_checkbox_toggle id=i label=lbl %}")
        html = tpl.render(Context({"i": "x", "lbl": "<script>alert(1)</script>"}))
        assert "<script>alert(1)" not in html

    def test_rejects_a_missing_id(self) -> None:
        tpl = Template('{% load tessera %}{% tessera_checkbox_toggle label="x" %}')
        with pytest.raises(ValueError, match="needs an id"):
            tpl.render(Context())

    def test_rejects_unknown_attrs(self) -> None:
        tpl = Template(
            '{% load tessera %}{% tessera_checkbox_toggle id="a" label="x" size="lg" %}'
        )
        with pytest.raises(ValueError, match="unexpected attrs"):
            tpl.render(Context())


class TestSwitcher:
    def _render(self, *, selected: str = "light") -> str:
        tpl = Template(
            "{% load tessera %}"
            '{% tessera_switcher name="theme" selected="' + selected + '" %}'
            '{% tessera_segment "system" icon="computer-desktop" %}System'
            "{% end_tessera_segment %}"
            '{% tessera_segment "light" icon="sun" %}Light{% end_tessera_segment %}'
            '{% tessera_segment "dark" icon="moon" %}Dark{% end_tessera_segment %}'
            "{% end_tessera_switcher %}"
        )
        return tpl.render(Context())

    def test_renders_radiogroup(self) -> None:
        html = self._render()
        assert "<fieldset" in html
        assert 'role="radiogroup"' in html

    def test_renders_a_segment_per_value(self) -> None:
        html = self._render()
        assert 'value="system"' in html
        assert 'value="light"' in html
        assert 'value="dark"' in html
        assert html.count("<svg") == SWITCHER_SEGMENTS

    def test_segments_share_the_group_name(self) -> None:
        assert self._render().count('name="theme"') == SWITCHER_SEGMENTS

    def test_selected_segment_is_checked(self) -> None:
        html = self._render(selected="light")
        assert re.search(r'id="theme-light"[^>]*\schecked', html)
        assert not re.search(r'id="theme-system"[^>]*\schecked', html)

    def test_uses_peer_checked_styling(self) -> None:
        assert "peer-checked:bg-bg-secondary" in self._render()

    def test_renders_segment_labels(self) -> None:
        html = self._render()
        assert "System" in html
        assert "Light" in html
        assert "Dark" in html

    def test_labelled_segment_shows_its_label(self) -> None:
        html = Template(
            "{% load tessera %}"
            '{% tessera_switcher name="tool" selected="select" %}'
            '{% tessera_segment "select" icon="cursor-arrow-rays" labelled=True %}'
            "Select{% end_tessera_segment %}"
            '{% tessera_segment "text" labelled=True %}Text{% end_tessera_segment %}'
            "{% end_tessera_switcher %}"
        ).render(Context())

        assert '<span class="sr-only">' not in html
        assert re.search(r"<span>\s*Select\s*</span>", html)
        assert re.search(r"<span>\s*Text\s*</span>", html)
        assert html.count("<svg") == 1

    def test_segment_missing_value_raises(self) -> None:
        with pytest.raises(TemplateSyntaxError, match="requires at least a value"):
            Template(
                "{% load tessera %}{% tessera_switcher %}"
                "{% tessera_segment %}X{% end_tessera_segment %}"
                "{% end_tessera_switcher %}"
            )

    def test_requires_name(self) -> None:
        with pytest.raises(TemplateSyntaxError, match="requires a name"):
            Template(
                "{% load tessera %}{% tessera_switcher %}"
                '{% tessera_segment "a" %}A{% end_tessera_segment %}'
                "{% end_tessera_switcher %}"
            ).render(Context())

    def test_segment_outside_switcher_raises(self) -> None:
        with pytest.raises(TemplateSyntaxError, match="must be used inside"):
            Template(
                '{% load tessera %}{% tessera_segment "a" %}A{% end_tessera_segment %}'
            ).render(Context())


class TestChoiceButtons:
    @staticmethod
    def _render(*, selected: str = "pl") -> str:
        return Template(
            "{% load tessera %}"
            '{% tessera_choice_buttons name="language" selected=selected %}'
            '{% tessera_choice_button "pl" lang="pl" %}Polski'
            "{% end_tessera_choice_button %}"
            '{% tessera_choice_button "en" lang="en" %}English'
            "{% end_tessera_choice_button %}"
            "{% end_tessera_choice_buttons %}"
        ).render(Context({"selected": selected}))

    def test_each_choice_submits_its_value_under_the_group_name(self) -> None:
        html = self._render()

        assert '<button type="submit" name="language" value="pl"' in html
        assert '<button type="submit" name="language" value="en"' in html

    def test_only_the_selected_choice_is_pressed(self) -> None:
        html = self._render(selected="en")

        assert re.search(r'value="en"[^>]*aria-pressed="true"[^>]*lang="en"', html)
        assert re.search(r'value="pl"[^>]*aria-pressed="false"', html)

    def test_choice_outside_a_group_raises(self) -> None:
        with pytest.raises(TemplateSyntaxError, match="must be used inside"):
            Template(
                "{% load tessera %}"
                '{% tessera_choice_button "a" %}A{% end_tessera_choice_button %}'
            ).render(Context())

    def test_group_requires_a_name(self) -> None:
        with pytest.raises(TemplateSyntaxError, match="requires a name"):
            Template(
                "{% load tessera %}{% tessera_choice_buttons %}"
                '{% tessera_choice_button "a" %}A{% end_tessera_choice_button %}'
                "{% end_tessera_choice_buttons %}"
            ).render(Context())

    def test_choice_missing_value_raises(self) -> None:
        with pytest.raises(TemplateSyntaxError, match="requires at least a value"):
            Template(
                "{% load tessera %}"
                '{% tessera_choice_buttons name="n" %}'
                "{% tessera_choice_button %}A{% end_tessera_choice_button %}"
                "{% end_tessera_choice_buttons %}"
            )


# The external row carries its own icon plus the exit arrow.
EXTERNAL_ROW_ICONS = 2


class TestActionDropdown:
    BASE = (
        "{% load tessera %}"
        '{% tessera_action_dropdown id="cal-menu" label="Add to calendar" %}'
        "<span>trigger</span>"
        "{% action_dropdown_menu %}"
        '{% tessera_action_dropdown_item "Google" href="https://g.example"'
        ' icon="calendar-days" external=True %}'
        '{% tessera_action_dropdown_item "Download" href="/f.ics" %}'
        "{% end_tessera_action_dropdown %}"
    )

    def test_wires_trigger_and_panel_to_the_menu_behavior(self) -> None:
        html = Template(self.BASE).render(Context())

        assert "data-menu-hover" in html
        assert 'aria-controls="cal-menu"' in html
        assert 'aria-expanded="false"' in html
        assert "aria-haspopup" not in html
        assert '<span class="sr-only">Add to calendar</span>' in html
        assert "<span>trigger</span>" in html

    def test_secondary_trigger_wears_the_button_look(self) -> None:
        html = Template(
            "{% load tessera %}"
            '{% tessera_action_dropdown id="m" trigger_variant="secondary" %}t'
            "{% action_dropdown_menu %}"
            '{% tessera_action_dropdown_item "Plain" href="/x" %}'
            "{% end_tessera_action_dropdown %}"
        ).render(Context())
        trigger = html.split("</button>")[0]

        assert VARIANT_CLASSES["secondary"] in trigger
        assert SIZE_CLASSES["md"] in trigger
        assert "rounded-lg" not in trigger

    def test_unknown_trigger_variant_raises(self) -> None:
        with pytest.raises(TemplateSyntaxError, match="trigger_variant must be one of"):
            Template(
                "{% load tessera %}"
                '{% tessera_action_dropdown id="m" trigger_variant="ghost" %}t'
                "{% action_dropdown_menu %}"
                '{% tessera_action_dropdown_item "Plain" href="/x" %}'
                "{% end_tessera_action_dropdown %}"
            ).render(Context())

    def test_hover_false_leaves_a_click_only_menu(self) -> None:
        html = Template(
            self.BASE.replace('label="Add to calendar"', "hover=False")
        ).render(Context())

        assert "data-menu-hover" not in html
        assert "sr-only" not in html

    def test_external_item_opens_a_new_tab_and_marks_the_exit(self) -> None:
        html = Template(self.BASE).render(Context())

        assert 'href="https://g.example"' in html
        assert 'target="_blank" rel="noopener"' in html
        assert html.count('target="_blank"') == 1
        assert html.count("<svg") == EXTERNAL_ROW_ICONS
        assert "<svg" not in html.split('href="/f.ics"')[1]

    def test_item_extra_attrs_and_iconless_rows_render(self) -> None:
        html = Template(
            "{% load tessera %}"
            '{% tessera_action_dropdown id="m" align="end" %}t'
            "{% action_dropdown_menu %}"
            '{% tessera_action_dropdown_item "Plain" href="/x" data_kind="plain" %}'
            "{% end_tessera_action_dropdown %}"
        ).render(Context())

        assert 'data-kind="plain"' in html
        assert "<svg" not in html.split("</button>")[1]
        assert "right-0" in html

    def test_form_item_submits_an_associated_form(self) -> None:
        html = Template(
            "{% load tessera %}"
            '{% tessera_action_dropdown id="m" %}t'
            "{% action_dropdown_menu %}"
            '{% tessera_action_dropdown_item "Hold" form="hold-form" %}'
            "{% end_tessera_action_dropdown %}"
        ).render(Context())

        assert '<button type="submit" form="hold-form"' in html
        assert "Hold" in html

    def test_form_item_cannot_be_external(self) -> None:
        with pytest.raises(
            TemplateSyntaxError, match="external is only valid with href"
        ):
            Template(
                "{% load tessera %}"
                '{% tessera_action_dropdown id="m" %}t'
                "{% action_dropdown_menu %}"
                '{% tessera_action_dropdown_item "Hold" form="hold-form"'
                " external=True %}"
                "{% end_tessera_action_dropdown %}"
            ).render(Context())

    def test_item_without_destination_is_a_plain_button(self) -> None:
        html = Template(
            "{% load tessera %}"
            '{% tessera_action_dropdown id="m" %}t'
            "{% action_dropdown_menu %}"
            '{% tessera_action_dropdown_item "QR" data_show_qr="qr-modal" %}'
            "{% end_tessera_action_dropdown %}"
        ).render(Context())
        assert '<button type="button" class="' in html
        assert 'data-show-qr="qr-modal"' in html
        assert "form=" not in html

    def test_item_rejects_href_and_form_together(self) -> None:
        with pytest.raises(TemplateSyntaxError, match="href or form, not both"):
            Template(
                "{% load tessera %}"
                '{% tessera_action_dropdown id="m" %}t'
                "{% action_dropdown_menu %}"
                '{% tessera_action_dropdown_item "Ambiguous" href="/x" form="x-form" %}'
                "{% end_tessera_action_dropdown %}"
            ).render(Context())

    def test_missing_id_raises(self) -> None:
        with pytest.raises(TemplateSyntaxError, match="needs an id"):
            Template(
                "{% load tessera %}{% tessera_action_dropdown %}t"
                "{% action_dropdown_menu %}{% end_tessera_action_dropdown %}"
            ).render(Context())

    def test_unknown_align_raises(self) -> None:
        with pytest.raises(TemplateSyntaxError, match="align must be one of"):
            Template(
                '{% load tessera %}{% tessera_action_dropdown id="m" align="up" %}t'
                "{% action_dropdown_menu %}{% end_tessera_action_dropdown %}"
            ).render(Context())


class TestTable:
    def test_extra_attributes_land_on_the_table(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            '{% tessera_table flush=True class="max-sm:block" role="table" '
            'aria_label="Tracks" data_kind="tracks" %}'
            "<tbody></tbody>{% end_tessera_table %}"
        )
        html = tpl.render(Context())
        table = re.search(r"<table[^>]*>", html)
        assert table is not None
        assert 'role="table"' in table.group()
        assert 'aria-label="Tracks"' in table.group()
        assert 'data-kind="tracks"' in table.group()
        assert "max-sm:block" in table.group()
        assert html.count('role="table"') == 1
        assert "flush" not in html

    def test_without_extra_attributes_the_table_carries_only_its_class(self) -> None:
        tpl = Template(
            "{% load tessera %}"
            "{% tessera_table %}<tbody></tbody>{% end_tessera_table %}"
        )
        table = re.search(r"<table[^>]*>", tpl.render(Context()))
        assert table is not None
        assert table.group() == '<table class="min-w-full divide-y divide-border">'


class TestRange:
    @staticmethod
    def _render(tag: str, **context: object) -> str:
        return Template("{% load tessera %}" + tag).render(Context(context))

    def test_renders_a_slider_at_its_value(self) -> None:
        html = self._render(
            '{% tessera_range name="size" min="0" max="4" step="1" value=page %}',
            page=0,
        )
        assert 'type="range"' in html
        assert 'value="0"' in html
        assert "data-range" in html

    def test_without_a_value_leaves_it_to_the_browser(self) -> None:
        html = self._render('{% tessera_range name="size" min="2.5" max="9" %}')
        assert "value=" not in html

    def test_passes_its_other_keywords_as_attributes(self) -> None:
        html = self._render(
            "{% tessera_range name='page' id='pager' min='1' max='3' value='2'"
            " hx_get='/grid/' hx_trigger='change' data_room_page=True %}"
        )
        assert 'id="pager"' in html
        assert 'hx-get="/grid/"' in html
        assert 'hx-trigger="change"' in html
        assert re.search(r"\sdata-room-page[\s>]", html)

    def test_escapes_attribute_values(self) -> None:
        html = self._render(
            '{% tessera_range name="size" min="0" max="2" aria_label=label %}',
            label='"><script>alert(1)</script>',
        )
        assert "<script>" not in html


class TestSwatch:
    @staticmethod
    def _render(tag: str, **context: object) -> str:
        return Template("{% load tessera %}" + tag).render(Context(context))

    def test_a_color_is_a_radio_named_by_its_label(self) -> None:
        html = self._render(
            '{% tessera_swatch "ink" name="color" label="Dark" color="#1c1917" %}'
        )
        assert 'type="radio"' in html
        assert 'name="color"' in html
        assert 'value="ink"' in html
        assert 'aria-label="Dark"' in html
        assert "background-color: #1c1917" in html

    def test_a_word_shows_its_label_instead_of_a_color(self) -> None:
        html = self._render(
            '{% tessera_swatch "auto" name="color" label="Auto" shape="word" %}'
        )
        assert ">Auto" in html
        assert "aria-label" not in html
        assert "background-color" not in html

    def test_marks_the_chosen_one_checked(self) -> None:
        html = self._render(
            '{% tessera_swatch "auto" name="c" label="Auto" shape="word"'
            " checked=True %}"
        )
        assert re.search(r"<input[^>]*\schecked[\s>]", html)

    def test_passes_its_other_keywords_to_the_swatch(self) -> None:
        html = self._render(
            '{% tessera_swatch "ink" name="c" label="Dark" data_text_swatch="ink" %}'
        )
        assert 'data-text-swatch="ink"' in html

    def test_escapes_label_and_color(self) -> None:
        html = self._render(
            '{% tessera_swatch "x" name="c" label=label color=color %}',
            label='"><script>alert(1)</script>',
            color='red"><script>alert(2)</script>',
        )
        assert "<script>" not in html
