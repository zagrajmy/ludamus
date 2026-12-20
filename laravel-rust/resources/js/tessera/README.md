# Tessera for React

Django's Tessera (`src/ludamus/gates/web/django/templatetags/tessera/`, partials
in `src/ludamus/templates/components/`) is the specification. This folder is the
same design system for the pages React renders: one component per Tessera tag,
with the tag's arguments as props, emitting the classes and data attributes
Django emits, so the stylesheets and keyframes in `resources/css` (copies of
Django's) apply unchanged.

Controls are written here and nowhere else. `scripts/tessera-lint.mjs` (part of
`scripts/lint.sh`) fails on:

- a raw `<button>`, `<input>`, `<select>`, `<textarea>` or `<dialog>` outside
  this folder, unless a comment directly above it reads
  `tessera-lint: native — <reason>` (a true one-off that must stay native; the
  reason says why), and a marker with no raw control under it;
- a `Pressable`, or a `@ui-sdk/react/button` imported into a page, whose classes
  draw Tessera's button look by hand (`btn`, `btn-*`, `icon-btn`): use
  `Button`, `IconButton`, `TextAction` or `DragHandle`.

Files not cleared yet are named in `scripts/tessera-allowlist.txt` (raw
controls) and `scripts/tessera-hand-looks.txt` (hand-drawn button looks). Both
only shrink: the lint fails on a line its base branch does not have
(`TESSERA_LINT_BASE`, `origin/laravel-rust` unless given) and on a listed file
with nothing left. `node scripts/tessera-lint.mjs --stats` counts per file the
`bare` looks, the hand-drawn looks, the native one-offs with their reasons and
the `@ui-sdk/react/*` imports outside this folder, then lists the **promotion
candidates**: one class string that two or more files write.

## Three rules

1. **A look that repeats is a Tessera component.** Django's tag, partial or the
   hand-written look several templates share becomes a component here, with the
   classes inside it and the variations as props (`look`, `size`, `tone`).
   `className` on a Tessera component is Django's `extra_class`: page layout
   (width, margin, grid placement), never colour, border or type.
2. **A true one-off is the page's own small component**, beside the page, on a
   `@ui-sdk/react` primitive (`@ui-sdk/react/button`, `/toggle`, `/popover`, …)
   or, where it must stay native, on the raw element with a
   `tessera-lint: native — <reason>` comment. It does not go through `bare` and
   it does not become a variant here. When `--stats` lists its classes as a
   promotion candidate, it is no longer one-off: promote it.
3. **`bare` is only for a look that belongs to another Tessera part**: the
   Markdown editor's mirror textarea, the write-in chips' input, a `Label`
   that a Django partial (not `label.html`) draws. A hand-written field is
   `look="legacy"`; a label only a screen reader reads is `visuallyHidden`; an
   in-place field is `inplace`. `--stats` counts what `bare` is left; each is a
   Django template that could use its Tessera tag.

`@ui-sdk/react` sits under the component where it renders Django's element; the
native element where it cannot. The table says which, and the section after it
why.

## Components

| Component (file) | Django | Built on | Emits |
| --- | --- | --- | --- |
| `Button` (`Button.tsx`) | `{% tessera_button %}` | `@ui-sdk/react/button` (a native `<button>`; `render={<a>}` with `href`, `render={<Link>}` with `href` and `visit`) | `btn btn-{primary,secondary,danger}` or the `link` look, size classes, `max-md:w-full` when it stretches, label in `.btn-label`; `size="btn"` is `.btn` alone, `size="btn-sm"` adds `text-sm` (the panel's hand-written `btn btn-secondary text-sm`); `variant="danger-quiet"` is `encounter/_organizer_actions.html`'s delete (`btn text-danger hover:bg-danger-bg`); danger variants carry `data-agent-confirm`; `dismiss` closes the dialog it sits in (`data-modal-close`); an `onClick` needs a `type` (or an `href`), so a converted `Pressable` never starts submitting a form; `target` and `rel` on a plain link |
| `TextAction` (`Button.tsx`) | the quiet text button templates write by hand (`text-sm text-foreground-muted hover:text-foreground`, `text-danger …`) | `@ui-sdk/react/button` | `tone` (`muted`, `secondary`, `primary`, `danger`, `muted-danger`), `size` (`inherit`, `xs`, `sm`), `medium`; `type="button"`; danger tones carry `data-agent-confirm` |
| `RowDeleteAction` (`Button.tsx`) | `components/_row_delete_action.html` | `TextAction` | "Delete" in `text-sm text-danger`, or the `reason` it cannot be deleted as muted text; `data-agent-confirm` is the `confirm` question |
| `HiddenSubmit` (`Button.tsx`) | `<button type="submit" class="sr-only">` (Enter in a filter submits) | `@ui-sdk/react/button` | `sr-only`; an agent presses it by name |
| `DragHandle` (`Button.tsx`) | the grip of a reorderable row (venue tree, programme order) | `@ui-sdk/react/button` | `icon-btn icon-btn-clear cursor-grab …`, the bars icon, `aria-label`; `pointerDrag` adds `touch-none`. The arrow keys are the page's |
| `Pressable` (`Button.tsx`) | a `<button>` a template writes by hand | `@ui-sdk/react/button` | the caller's classes; `type="button"` |
| `IconButton` (`Button.tsx`) | `{% tessera_icon_button %}` | `@ui-sdk/react/button` | the icon-button look, `aria-label` (required); `look="plain"` is `app.css`'s `.icon-btn` that templates write by hand, `look="clear"` adds `.icon-btn-clear` |
| `DialogCloseButton` (`Button.tsx`) | `{% tessera_dialog_close_button %}` | `@ui-sdk/react/button` | `icon-btn icon-btn-clear size-11`, `data-modal-close`; a press closes its dialog |
| `Input`, `HiddenInput` (`Input.tsx`) | `components/text-field.html` | `@ui-sdk/react/input` (a native `<input>`); hidden is native | the field look, `aria-invalid:border-danger`, `inputmode` and `spellcheck` by type; `look="legacy"` (`LEGACY_FIELD_LOOK`: Django's pre-Tessera `w-full border … px-4 py-2 …` field, one constant for `Input`, `Textarea` and `Select`); `inplace` and `unit` (`{% tessera_inplace %}`) |
| `Textarea` (`Textarea.tsx`) | `components/textarea.html` | `@ui-sdk/react/textarea` | the field look; `look="legacy"`, `inplace="textarea"`; `components/MarkdownTextarea` wraps it for `markdown` and takes the field's wiring from its scope |
| `Label`, `Legend`, `RequiredMark` (`Label.tsx`) | `components/label.html` | `@ui-sdk/react/label`; `<legend>` native | label look, `*` (`aria-hidden`) and "(required)" (`sr-only`); `look="legacy"` is Django's hand-written `block text-sm font-medium text-foreground-secondary mb-1` (marked required only when told); `visuallyHidden` is `sr-only` |
| `Field`, `FieldScope`, `HelpText`, `FieldError`, `FormErrors` (`Field.tsx`) | `{% tessera_field %}`, `render_help_text`, `render_errors`, `{% tessera_errors %}` | own context (`field-context.ts`) | `flex gap-y-0.5 not-last:mb-4` (`flush` drops the margin for a page that spaces with `gap-*`); ids `id_<name>`, `id_<name>_help`, `id_<name>_error`; `error` may be a list; `FieldError` draws one `<p>`, or a `<div>` of them, in `look` `tessera`, `legacy` (`mt-1 text-sm text-danger`) or `dynamic`; `announce` makes it `role="alert"` (the duration steppers' block); `HelpText` has `tessera` and `legacy` looks too |
| `Select` (`Select.tsx`) | `{% select %}`, `render_select` | native `<select>` | the field look; `<optgroup>` for groups; `size="sm"` is the panel toolbar's select (`timetable-log.html`); `look="legacy"`, `inplace="select"` |
| `Stepper` (`Stepper.tsx`) | `components/stepper-field.html` | `@ui-sdk/react/number-input`, as Django's is `@ui-sdk/web`'s | Django's group, button and input classes; a text input `role="spinbutton"` with `inputmode="numeric"` and `aria-valuemin/max/now`, `min`, `max` and `name` on the input itself, so it posts a bare number as Django's does; repeats while a button is held, clamps on commit, disables a button at its bound; `label` names the buttons ("Decrease: …"); `ariaLabel` names a stepper with no visible label (a ticket's "How many: …", ImportReview's hours and minutes); in a `FieldScope` it takes the field's id, name and error |
| `Combobox` (`Combobox.tsx`) | `{% tessera_combobox %}` | Django's own `@ui-sdk/web/combobox` custom elements and `combobox-chips.ts` | Django's markup, byte for byte |
| `Checkbox`, `CheckboxToggle`, `IconToggle` (`Checkbox.tsx`) | `components/checkbox-field.html`, `{% tessera_checkbox_toggle %}`, `{% tessera_icon_toggle %}` | native `<input type="checkbox">` | `accent-primary` box; `has-checked:` on the label |
| `CheckboxField` (`Checkbox.tsx`) | `{% tessera_field %}` of a checkbox (`render_checkbox_field`) | `Checkbox` in a `FieldScope` | the box with its label inline, then help text and error |
| `Radio`, `Swatch`, `ChoiceButton` (`Radio.tsx`) | `{% radio %}`, `{% tessera_swatch %}`, `components/choice-group.html` | native `<input type="radio">` | as Django |
| `ChoiceField` (`Radio.tsx`) | `{% tessera_field %}` of a `RadioSelect` or `CheckboxSelectMultiple` (`render_multi_choice_field`) | `ChoiceList` with `ChoiceOption`s, or `ChoiceButton`s with `toggle`, in a `FieldScope` | `<fieldset>`, `Legend` (no required mark once a radio is picked), the group described by its help or error, ids `id_<name>_<n>`; a required radio field with one option is a hidden input (`_sole_choice_input`) |
| `ChoiceList`, `ChoiceOption` (`Radio.tsx`) | `components/choice-group.html`, for a group a template lays out itself | native radio or checkbox | `mt-2 space-y-1`, or `flex flex-wrap gap-2` with `toggle`; the `<fieldset>` and `Legend` around it are the page's |
| `Switcher` (`Switcher.tsx`) | `{% tessera_switcher %}` | native radios in a `role="radiogroup"` | `peer-checked:` segments |
| `ChoiceButtons` (`Switcher.tsx`) | `{% tessera_choice_buttons %}`, `{% tessera_choice_button %}` | `@ui-sdk/react/button` (`Pressable`), one submit button per choice | the switcher's track; `aria-pressed` on the current choice |
| `Range` (`Range.tsx`) | `{% tessera_range %}` | native `<input type="range">` | `data-range`, `--fill` |
| `HiddenFileInput` (`FileInput.tsx`) | a hidden `<input type="file" multiple>` a page's script fills (the cover designer's assets on `panel/event-settings.html`) | native | `id_<name>`, `hidden`, `tabIndex={-1}` |
| `Dropzone` (`FileInput.tsx`) | `render_file_input`, `components/file-dropzone.html` | native `<input type="file">`; its remove buttons are `Pressable` | `data-dropzone`, `data-state`, `data-dropzone-*` parts; `multiple` (Django's `MultiImageField`: the first file previewed, `name +n`, the total size), `inplace` (`INPLACE_DROPZONE_LOOK`), `required`; inside a `FieldScope` it takes the field's id, name, error and help |
| `FileField`, `FileHelp` (`FileInput.tsx`) | `{% tessera_field %}` of a file field, `render_file_help` | `Dropzone` in a `FieldScope` | label, dropzone with its error, the hint ending with the cover designer's link (`designer`) |
| `AvatarDropzone` (`FileInput.tsx`) | `components/avatar-dropzone.html` (`{% tessera_inplace %}` of an avatar-shaped file field) | native `<input type="file">` over the circle | `data-dropzone`, `data-state`; hover and focus overlay, solid border once a picture is set, the picked photo at once, its name and size `sr-only`, the error `id_<name>-error` |
| `Tabs`, `Tab`, `TabShell` (`Tabs.tsx`) | `{% tabs %}`, `{% tab %}`, `{% tab_shell %}` | Inertia `<Link role="tab">` | `tab-nav-scroll`, `tab-nav`, `tab-nav-link`, `aria-selected`, `tab-shell*` (`tabs.css`); a `Tab`'s `onClick` that calls `preventDefault()` switches a view in place instead of visiting (the event page's list and rooms views). `layouts/Panel.tsx`'s `TabShell` (the panel's tab row) is this one |
| `Table` (`Table.tsx`) | `{% tessera_table %}` | native `<table>` | `card overflow-hidden` or the flush wrapper |
| `Dialog`, `ConfirmDialog`, `dismissDialog` (`Dialog.tsx`) | `<dialog class="modal">`, `components/confirm-dialog.html`, `modal.ts`'s `dismissDialog` | native `<dialog>` | `modal`, `modal-capped`, `[open]`, `::backdrop`, `vt-page-live` (`modal.css`); `size="md"` is `w-[calc(100%-2rem)] max-w-md p-0`; a press on the backdrop (outside the dialog's box, as `modal.ts` measures it) closes it; without `open` the caller opens it through `ref` (an object or a callback ref; `useUrlDialog`), and Escape, the backdrop and `dismissDialog` close it with the exit motion; `onDismiss` replaces `dismissDialog` for a dialog that leaves in its own motion (the session dialog morphs back into its card) |
| `BottomSheet` (`BottomSheet.tsx`) | `{% bottom_sheet %}` | `bottom-sheet.ts` on a `<section>` | `bottom-sheet*`, `data-bottom-sheet`, `data-height`, `data-open` |
| `ActionDropdown`, `ActionDropdownItem` (`ActionDropdown.tsx`) | `{% tessera_action_dropdown %}`, `{% tessera_action_dropdown_item %}`, `components/menu_surface.html`, a `data-menu` a template writes by hand | Django's `menu.ts` itself (`@client/menu`'s `initMenu`, imported in an effect and destroyed on unmount), on a native button | `data-menu*`, `aria-expanded`, `data-menu-visible`, the panel pinned where a card would cut it off; an item's `onClick` runs on a link too; `tone="danger"` carries `data-agent-confirm`; an open menu closes when an Inertia visit starts, as a page load closes it in Django; `look` (`HandMenuLook`: `root`, `trigger`, `panel`, `surface`, `origin`, `elevated`) is a hand-written menu's classes, with `haspopup` and `corridor` |
| `DayFoldToggle` (`DayFoldToggle.tsx`) | `components/day-fold-toggle.html` | `@ui-sdk/react/button` | `data-day-fold`, `data-day-name`, `data-day-date`, the chevron `schedule-fold.css` turns on `aria-expanded`; controlled with `expanded`/`onToggle`, or left to `room-lanes.ts`; `bar` adds the sticky day bar's hooks |
| `InfoPopover` (`InfoPopover.tsx`) | `components/info_popover.html` | `<details>` | `data-info-popover` |
| `MultiselectFilter` (`MultiselectFilter.tsx`) | `components/multiselect-filter.html` | native | as Django |
| `Copy` (`Copy.tsx`) | `{% tessera_copy %}` (`variant="button"`, `"menu-item"`), `{% tessera_copy_chip %}` (`"chip"`), the icon copy button beside a link (`"icon"`); `origin` | `@ui-sdk/react/button` (`Pressable`) | `btn btn-secondary text-sm w-full`, the menu row, `icon-btn gap-1.5 …` with the text in `<code>`, or `icon-btn`; `label` names a chip or icon; the bubble says "Copied!" for `copy.ts`'s 1.5 s and keeps the words through its fade; `onDone` runs when it goes (the encounter page's save prompt) |
| `CopyField` (`Copy.tsx`) | a read-only link with its copy button (`party_detail.html`'s invite, `sphere/panel/team.html`'s invitation) | `Input` and `Copy variant="icon"` | the muted read-only field, `data-ph-no-capture`; `copyLabel`, `fieldLabel` |
| `DynamicField` (`DynamicField.tsx`) | `{% dynamic_field %}` (`components/dynamic-field.html`, `dynamic-field-label.html`) | `Input`, `Select`, `Checkbox`, `Label`, `Legend`, `VisibilityIcon`, `components/WriteInChips` | one organizer-defined field by type (text, select, checkbox group, checkbox), its write-in, help and errors; ids `id_<key>`, `id_<key>_custom`, `_help`, `_error` |
| `SplitView`, `SplitViewList` (`SplitView.tsx`) | `{% split_view %}`, `{% split_view_list %}` | `<div>` | `grid gap-6 items-start`, two columns (`minmax(0,20rem)` and the rest) on a wide screen while an item is opened, else `max-w-2xl`; the list column hides on a narrow screen while an item is opened |
| `StatCard` (`StatCard.tsx`) | `components/stat_card.html` | `<div>` | `rounded-xl border border-border bg-bg-tertiary p-3`, the number `text-2xl font-semibold tabular-nums` with `/of` and `suffix`, the label `mt-0.5 text-xs text-foreground-muted` |
| `VisibilityBadge`, `VisibilityIcon`, `VisibilityHeader`, `VisibilityLegend`, `EyeIcon` (`Visibility.tsx`) | `components/visibility-badge.html`, `visibility-icon.html`, `visibility-header.html`, `visibility-legend.html`, `icon-eye.html` | `<span>`, `<div>` | who reads a field: an eye in `success` for the public, a lock in `foreground-muted` for organizers; the badge is a `rounded-full` pill, the header a `text-xs font-medium` line above a group of answers |
| `LinkTile` (`LinkTile.tsx`) | `{% tessera_link_tile %}` | `<a>` | as Django |
| `inplaceLook`, `InplaceUnit` (`Inplace.tsx`) | `{% tessera_inplace %}`, `inplace_look` | the `inplace` prop of `Input`, `Textarea` and `Select` | the in-place look per shape |
| `Icon` (`../components/Icon.tsx`) | `{% icon %}` | `<svg>` | Heroicon paths |

Not here yet: `components/checkbox-tree.html` (the venue tree on
`pages/EventMaps.tsx` draws it with `Checkbox` and `Pressable`),
`components/event_card.html` (drawn by `components/FeedCard.tsx`),
`_session_fact.html` (a local `Fact` in
`pages/Propose.tsx`), and the `<name>-clear` checkbox of `file-dropzone.html`:
`Dropzone` reports a removal through `onPick` instead, and each page posts it.
`PersonalField` carries no `isPublic`, so `DynamicField` draws no visibility
badge on the panel's personal-data and session fields, where Django does. `Icon`
and `icons.ts` stay in `components/` until the pages that import them (124
files) are migrated; moving them is one rename.

## Where ui-sdk is not the element, and why

- **`Select`, `Checkbox`, `Radio`, `Range`**: Django shows the browser's own
  controls (`accent-primary`, the platform's picker, `::-webkit-slider-*`).
  `@ui-sdk/react`'s are a `<button role="checkbox">` beside a hidden input, a
  listbox it draws, a track of `<div>`s. No CSS makes them the same pixels.
- **`Dropzone`, `AvatarDropzone`**: Django's `<input type="file">` lies over the
  whole zone, so a file dropped on it lands in the input, the browser's
  `required` bubble points at it, its label names it, and Playwright's
  `setInputFiles` and a drop through CDP reach it by that name.
  `@ui-sdk/react/file-input` keeps its input out of the tab order and the
  accessibility tree and names a trigger button instead, which a drop zone must
  sit beside; and it shows its files as a list, where Django previews the one
  picked.
- **`Field`**: `@ui-sdk/react/field` points its label at an id it generates, so
  a control given Django's `id_<name>` is no longer the label's target, and its
  error part replaces the browser's validation bubble, which Django's pages
  show. `FieldScope` does the wiring instead.
- **`Dialog`**: `modal.css` selects `dialog[open]` and `::backdrop` and animates
  the exit on a view transition; `@ui-sdk/react/dialog` renders a `<div
  role="dialog">`. (`ConfirmDialog` was on `@ui-sdk/react/alert-dialog` and had
  none of Django's motion; `npm run motion` shows it.)
- **`ActionDropdown`**: the surface animates on `data-menu-visible` and the
  panel hides after the exit transition; a `role="menu"` would also change what
  a screen reader hears.
- **`Tabs`**: these tabs are links to pages. `@ui-sdk/react/tabs` switches
  panels on one page.
- **The bookmark** (`components/event/Bookmark.tsx`) is a native
  `<button aria-pressed>` marked
  `tessera-lint: native`: there is one per session on the public schedule, and
  a ui-sdk toggle per session triples the server render's cost. Django's
  `_bookmark` is the same plain button.
- **`DayFoldToggle`**: `@ui-sdk/react/collapsible` wants a panel element; the
  rooms grid spreads a day over grid rows with none, and the ledger's panel is a
  sibling of the heading the toggle sits in. It is a ui-sdk button with
  `aria-expanded`.
- **`HiddenFileInput`**: no one sees or tabs to it; the cover designer's script
  fills it. ui-sdk's file input adds a trigger button the page must not show.
- **The event filter combobox** (`components/event/Combobox.tsx`) stays
  hand-built: `@ui-sdk/react/combobox` with `multiple` empties the input after
  each pick, where Django's `combobox.ts` shows the picks joined, and the specs
  check that.
- **`Combobox`**: it already is ui-sdk, the web-component build Django's pages
  use, loaded from Django's source. Moving it to `@ui-sdk/react/combobox` would
  make it visible to the agent bridge; it needs the chips behaviour of
  `combobox-chips.ts` rebuilt and `npm run motion`.

`@ui-sdk/react`, `@ui-sdk/core` and Django's `@ui-sdk/web` are all at
0.1.0-beta.26, and must move together: the combobox here loads Django's
`@ui-sdk/web` build from Django's source on this package's core.

## A field

```tsx
// Django's {% tessera_field %}: label, control, help text, error.
<Field
  name="email"
  label={t("Email")}
  help={t("We never show it.")}
  error={errors.email}
  required
>
  <Input type="email" />
</Field>

// {% tessera_field %} of a checkbox, and of a radio group.
<CheckboxField
  name="good_faith"
  label={t("I agree.")}
  error={errors.good_faith}
/>
<ChoiceField
  type="radio"
  toggle
  name="seeking"
  label={t("Looking for")}
  required
  options={[{ value: "players", label: t("Players") }]}
  checked={[seeking]}
  error={errors.seeking}
/>

// A Django template that writes its field by hand: the same wiring, the
// legacy look.
<FieldScope name="name" error={errors.name} required>
  <Label look="legacy" required>{t("Name")}</Label>
  <Input look="legacy" />
  <FieldError look="legacy" />
</FieldScope>
```

Inside a `Field` or `FieldScope` the control takes `id="id_<name>"`, `name`,
`required`, `aria-invalid` while there is an error, and `aria-describedby`
naming the help text and the error that are on the page (each once); the label
points at it. What the caller passes wins.

## Accessibility contract

- Every control has an accessible name: a `Label`, `label` (`Checkbox`,
  `IconToggle`, `IconButton`, where the type requires it) or `aria-label`.
- An error is tied to its control (`aria-describedby`, `aria-invalid`); a
  required field says so (`required` on the control, "(required)" in the label).
- `Dialog` returns focus to its opener (the browser does, for `showModal()`),
  closes on Escape and on a press outside; `ConfirmDialog` focuses Cancel.
  `ActionDropdown` returns focus to its trigger on Escape.

## Agents (WebMCP)

`agent.ts` registers `@ui-sdk/react/agent`'s three tools (`snapshot`, `act`,
`query`) on `document.modelContext`; `app.tsx` loads it only in a browser that
has that API. Django's pages expose nothing to agents today, so this is all new.

- Seen by the agent: everything built on a ui-sdk primitive, so `Button`,
  `Pressable`, `TextAction`, `RowDeleteAction`, `HiddenSubmit`, `IconButton`,
  `DragHandle`, `DayFoldToggle`, `Input`, `Textarea`, `Stepper`,
  `ChoiceButtons`, `Copy` and a `Dropzone`'s remove buttons. It names them by
  their accessible name.
- Not seen: `Select`, `Checkbox`, `Radio`, `Range`, the file input of `Dropzone`
  and `AvatarDropzone`, `Combobox` (native elements, or the web-component
  build). Exposing them takes a `definePrimitive` wrapper with an `agent` key
  around the native element; that is the next step, not a restyle.
- Left to the person: a `danger` or `danger-quiet` `Button`, a danger
  `TextAction`, `RowDeleteAction`, a danger `ActionDropdownItem` and the buttons
  of a `ConfirmDialog` carry `data-agent-confirm`, and the registered `allow`
  refuses any step that needs confirming. A password `Input` is `data-agent-secret`.
- A page author passes: an accessible name on every control (the lint cannot see
  a missing one), `data-agent-confirm="what it does"` on anything else that
  spends, sends or deletes, and `data-agent-hidden` around what an agent must
  not read.

## Motion

`npm run motion` (`scripts/motion.mjs`) opens and closes each animated control
on Django and on this server and compares what `document.getAnimations()`
reports. A component counts as migrated when its scenario is equal. It also
fails when a stylesheet in `resources/css` that is a copy of Django's has
drifted; the known differences are pinned in `scripts/motion/scenarios.mjs`.

## Migrating a file

State now: no raw control is left outside this folder (`tessera-lint: 0 raw
controls`) and one native one-off is marked; `--stats` counts 171 `bare` looks
and 40 hand-drawn button looks in the 24 files of
`scripts/tessera-hand-looks.txt`. Read these first: `pages/Report.tsx` (`Field`,
`FormErrors`, `CheckboxField`: Django's `{% tessera_form %}`),
`pages/Board/Create.tsx` (`Field`, `ChoiceField`, `FileField`, and the one
group its template writes by hand), and `pages/Panel/Tracks.tsx` (a panel
list); then a migrated page of the kind you are working on.

### How to apply the new parts

| Old pattern | Component |
| --- | --- |
| `<Pressable className="btn btn-secondary text-sm">` (and `btn btn-primary …`) | `<Button variant="secondary" size="btn-sm" type="button" onClick>` |
| `<Pressable className="btn btn-primary w-full">` | `<Button size="btn" className="w-full">` |
| `<Pressable className="btn text-danger hover:bg-danger-bg">` | `<Button variant="danger-quiet">` |
| `<Pressable className="text-sm text-foreground-muted hover:text-foreground">` and other quiet text buttons | `<TextAction tone size>` (`tone="danger"` or `"muted-danger"` for a way out) |
| a panel row's `text-danger` "Delete", or the reason in its place | `<RowDeleteAction reason confirm onPress>` |
| `<Pressable className="icon-btn …">` with an icon | `<IconButton look="plain" icon label>` (`look="clear"` for `icon-btn-clear`) |
| a reorder grip (`icon-btn icon-btn-clear cursor-grab …`) | `<DragHandle label pointerDrag>` |
| `<Pressable type="submit" className="sr-only">` | `<HiddenSubmit>` |
| a day's fold button (`data-day-fold`) | `<DayFoldToggle name date expanded onToggle>` |
| a toolbar `<Select bare className="text-sm … px-3 py-1.5 …">` | `<Select size="sm">` |
| `Label`/`Input`/`Textarea`/`Select`/`HelpText`/`FieldError` `bare` with Django's hand-written field classes (`w-full border border-border rounded-lg px-4 py-2 …`, `block text-sm font-medium text-foreground-secondary mb-1`, `mt-1 text-sm text-danger`) | the same part with `look="legacy"` |
| `HelpText bare className="mt-1 text-xs text-foreground-muted"` | `<HelpText />` (that is its own look) |
| `Label bare className="sr-only"`, `Legend bare className="sr-only"` | `visuallyHidden` |
| `Input bare className={inplaceLook(...)}` | `<Input inplace="text">` (`unit`), `<Textarea inplace="textarea">`, `<Select inplace="select">` |
| a read-only link `Input` beside a copy button | `<CopyField url copyLabel>` |
| `CopyChip`, `CopyLinkButton` | `<Copy variant="chip">`, `<Copy variant="icon" label>` |
| a `<fieldset>` with `Legend`, `ChoiceList` and a `FieldScope` for its error, for a `{% tessera_field %}` of a radio or checkbox group | `<ChoiceField type options checked>` (`toggle` for the button row) |
| `Checkbox` + `FieldScope` + `HelpText` for a `{% tessera_field %}` of a checkbox | `<CheckboxField name label help error>` |
| a hand-written `data-menu` (`DisclosureMenu`) | `<ActionDropdown look={{ trigger, surface, … }} label>` |
| a dialog's own `shut` helper, or `onClick={() => ref.current?.close()}` on its Cancel | `<Button dismiss>` or `<DialogCloseButton>`: they close the dialog with its exit motion |
| `className="w-[calc(100%-2rem)] max-w-md p-0"` on a `Dialog` | `size="md"` |
| a field wrapped in `<div>` only to drop `not-last:mb-4` | `<Field flush>` |
| a hand-written error list with `role="alert"` (`StepperError`) | `<FieldScope error><FieldError announce /></FieldScope>` |

### Raw pattern → component

| Raw | Tessera |
| --- | --- |
| `<button type="submit" className="btn btn-primary px-4 py-2 text-sm">` | `<Button fullWidthMobile={false}>` (add `variant`, `disabled`, `name`, `value` as they were) |
| the same with `max-md:w-full` | `<Button>` |
| `className="btn btn-secondary"` and nothing else | `<Button variant="secondary" size="btn">` |
| `px-3 py-1.5 text-xs gap-1.5 rounded-xl` / `px-6 py-3 text-base` | `size="sm"` / `size="lg"` |
| `<a className="btn …"><Icon …/><span className="btn-label">…` | `<Button href={…} icon={…}>` |
| any other `<button>` (a card that opens, a chip's remove) used once | the page's own small component on `@ui-sdk/react/button` or `Pressable`; if its classes show up as a promotion candidate, a Tessera part |
| `<input type="hidden">` | `<HiddenInput>` |
| `<label htmlFor>` + `<input>` + help `<p>` + error `<p>` | `<Field>` when Django uses `{% tessera_field %}`; `<FieldScope>` with `look="legacy"` parts when Django writes the field by hand |
| `<select>` / `<textarea>` | `<Select>` / `<Textarea>` (`look="legacy"` for the hand-written look) |
| `<input type="checkbox">` / `type="radio"` | `<CheckboxField>` / `<ChoiceField>` for a form field; `<Checkbox>` / `<Radio>` inside a page's own row; `sr-only peer` radios in a pill row are `Switcher` or `ChoiceButton` |
| `<input type="range">` / `type="file"` | `<Range>` / `<FileField>` (or `<Dropzone>` in a page's own layout) |
| `<dialog className="modal …">` with `showModal()`/`close()` in an effect | `<Dialog open onClose labelledBy size="md">`; delete the effect and the `onCancel`/`onClick` handlers |
| a local `function Field`/`FieldError` helper | delete it; use `Field`, or `FieldScope` and its parts |

### Traps

- Tessera's `md` `Button` stretches on a phone (`max-md:w-full`) and a
  hand-written `btn … px-4 py-2 text-sm` does not: pass
  `fullWidthMobile={false}`, or pixels differ at 390px.
- `Button` is a submit button, as Django's tag is. A `Button` with `onClick`
  must say its `type` (the types refuse it otherwise), so a `Pressable` turned
  `Button` does not start submitting the form around it.
- `Button` wraps its label in `.btn-label`; do not also write the span.
- Inside a `FieldScope` do not pass `id`, `name`, `aria-invalid` or
  `aria-describedby` for the field's own help and error: the scope adds them.
  The help id is `id_<name>_help` (some pages wrote `_helptext`); the error id is
  `id_<name>_error` (some wrote `_errors`).
- `Field` gives its control `required`, so the browser's own bubble stops an
  empty submit, as Django's pages do. A spec that posts an empty required field
  to see the server's error needs the field filled or `noValidate`.
- `HelpText` and `FieldError` draw only when the scope has `help` / `error`.
- A `<dialog>`'s content must not change in the render that closes it: the exit
  animation snapshots it. `ConfirmDialog` keeps its last message for that
  reason, and `pages/Panel/Discounts.tsx` keeps the last row it assigned.
- `ConfirmDialog` is a native `<dialog>` and stays in the DOM while shut; a spec
  that counts dialogs or reads text must look for visible ones.
- The commit hook runs `oxfmt` and `oxlint` on staged files: run `aube exec
  --no-install oxfmt <files>` from the repo root, and remove imports the
  migration orphaned (`Icon`, icon names), or the commit is refused.
- Controls inside HTML strings (`cover-designer/*.html`, `Combobox.tsx`) are not
  JSX; leave them.
- Django's side of `npm run pixels`/`motion` needs
  `src/ludamus/static/vendor/htmx.min.js` (git-ignored; copy it from a checkout
  that has it) and `src/ludamus/client` built (`npx vite build` there).

### Checking one file

```sh
cd laravel-rust
# first delete the file's line from scripts/tessera-allowlist.txt or scripts/tessera-hand-looks.txt
node scripts/tessera-lint.mjs
# bare, hand looks, native one-offs, promotion candidates
node scripts/tessera-lint.mjs --stats
npm run types:check
npm run build:ssr
npm run pixels -- --roles <role> --langs en,pl --viewports 1280x800,390x844 /the/page
# compare each ratio with the same command run before the change: it must not rise
# when the file has a dialog, menu, sheet or flash
npm run motion
# the specs that cover the page: grep tests/e2e/tests for its URL or copy
mise run rust:e2e -- <specs>
```

### Left

- The 24 files of `scripts/tessera-hand-looks.txt`: each `Pressable` there
  becomes `Button`, `TextAction`, `IconButton` or `DragHandle` (the table
  above).
- The `bare` looks: most are Django's hand-written field (`look="legacy"`),
  which `--stats` lists as the largest promotion candidates.
- The components under "Not here yet".
- `TesseraCombobox` takes no error: Django's `has_errors` and `described_by` on
  the listing's tag picker are not drawn.
- Accessibility specs under `tests/e2e/tests` (label/error wiring, focus
  return): not written.
- `session-tags.css` and `filters.css` differ from Django's by a stale comment
  path; copying Django's comment is a safe one-line change each (then update the
  pins in `scripts/motion/scenarios.mjs`).
