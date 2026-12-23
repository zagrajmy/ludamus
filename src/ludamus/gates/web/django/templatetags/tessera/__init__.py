"""Tessera design-system template tags.

Usage:
    {% load tessera %}

    {% icon "calendar" %}
    {% icon "calendar" variant="solid" class="w-5 h-5" %}

    {% select id="color" name="color" required=True %}
        <option value="">Pick one...</option>
    {% end_select %}

    {% tessera_combobox id="host" name="host" %}
        <option value="">Everyone</option>
    {% end_tessera_combobox %}

    {% tabs %}
        {% tab "home" icon="home" href="/home/" active=True %}Home{% end_tab %}
    {% end_tabs %}

    {% tessera_form form %}
    {% tessera_field form.name %}
    {% tessera_button "Submit" %}
    {% tessera_errors form %}
    {% tessera_sole_choice form.space as space %}
"""

from ._registry import register
from .action_dropdown import (
    ActionDropdownNode,
    do_action_dropdown,
    tessera_action_dropdown_item,
)
from .bottom_sheet import BottomSheetNode, bottom_sheet
from .checkbox import tessera_checkbox_toggle
from .combobox import ComboboxNode, do_combobox
from .copy import copy_lines, tessera_copy, tessera_copy_chip, tessera_copy_popover
from .dialog_close_button import tessera_dialog_close_button
from .dynamic_field import dynamic_field
from .form import (
    tessera_button,
    tessera_cover_heading_field,
    tessera_errors,
    tessera_field,
    tessera_form,
    tessera_inplace,
    tessera_sole_choice,
)
from .icon import icon
from .icon_button import tessera_icon_button
from .icon_toggle import tessera_icon_toggle
from .link_tile import tessera_link_tile
from .radio import RadioNode, do_radio
from .range import tessera_range
from .select import SelectNode, do_select
from .swatch import tessera_swatch
from .switcher import (
    ChoiceButtonNode,
    ChoiceButtonsNode,
    SegmentNode,
    SwitcherNode,
    tessera_choice_button,
    tessera_choice_buttons,
    tessera_segment,
    tessera_switcher,
)
from .tab_shell import TabShellBodyNode, TabShellNode, tab_shell, tab_shell_body
from .table import TableNode, do_tessera_table
from .tabs import TabNode, TabsNode, do_tab, do_tabs

__all__ = [
    "ActionDropdownNode",
    "BottomSheetNode",
    "ChoiceButtonNode",
    "ChoiceButtonsNode",
    "ComboboxNode",
    "RadioNode",
    "SegmentNode",
    "SelectNode",
    "SwitcherNode",
    "TabNode",
    "TabShellBodyNode",
    "TabShellNode",
    "TableNode",
    "TabsNode",
    "bottom_sheet",
    "copy_lines",
    "do_action_dropdown",
    "do_combobox",
    "do_radio",
    "do_select",
    "do_tab",
    "do_tabs",
    "do_tessera_table",
    "dynamic_field",
    "icon",
    "register",
    "tab_shell",
    "tab_shell_body",
    "tessera_action_dropdown_item",
    "tessera_button",
    "tessera_checkbox_toggle",
    "tessera_choice_button",
    "tessera_choice_buttons",
    "tessera_copy",
    "tessera_copy_chip",
    "tessera_copy_popover",
    "tessera_cover_heading_field",
    "tessera_dialog_close_button",
    "tessera_errors",
    "tessera_field",
    "tessera_form",
    "tessera_icon_button",
    "tessera_icon_toggle",
    "tessera_inplace",
    "tessera_link_tile",
    "tessera_range",
    "tessera_segment",
    "tessera_sole_choice",
    "tessera_swatch",
    "tessera_switcher",
]
