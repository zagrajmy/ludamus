# Tessera for React

Django's Tessera (`src/ludamus/gates/web/django/templatetags/tessera/`, partials
in `src/ludamus/templates/components/`) is the specification. This folder is the
same design system for the pages React renders: one component per Tessera tag,
with the tag's arguments as props, emitting the classes and data attributes
Django emits, so the stylesheets and keyframes in `resources/css` (copies of
Django's) apply unchanged.

Controls are written here and nowhere else. `scripts/tessera-lint.mjs` (part of
`scripts/lint.sh`) fails on a raw `<button>`, `<input>`, `<select>`,
`<textarea>` or `<dialog>` outside this folder. `scripts/tessera-allowlist.txt`
names the files not migrated yet; it only shrinks.

## Three rules

1. **The look lives in the component.** `className` on a Tessera component is
   Django's `extra_class`: page layout (width, margin, grid placement), never
   colour, border or type.
2. **`bare` is for what Django hand-rolls.** Many Django templates write a
   control by hand (`report.html`'s inputs, a `class="text-danger"` row action).
   The React page must paint the same pixels, so it passes those classes with
   `bare`, and they are the whole look. A `bare` control still goes through the
   component: it gets the field wiring, the accessible name and the agent
   bridge. `node scripts/tessera-lint.mjs --stats` counts `bare` per file; each
   one is a Django template that could use its Tessera tag, not a reason to add
   a variant here.
3. **`@ui-sdk/react` under the component where it renders Django's element; the
   native element where it cannot.** The table says which, and why.

## Components

| Component (file) | Django | Built on | Emits |
| --- | --- | --- | --- |
| `Button` (`Button.tsx`) | `{% tessera_button %}` | `@ui-sdk/react/button` (a native `<button>`; `render={<a>}` with `href`, `render={<Link>}` with `href` and `visit`) | `btn btn-{primary,secondary,danger}` or the `link` look, size classes, `max-md:w-full` when it stretches, label in `.btn-label`; `size="btn"` is `.btn` alone; `target` and `rel` on a plain link |
| `Pressable` (`Button.tsx`) | a `<button>` a template writes by hand | `@ui-sdk/react/button` | the caller's classes; `type="button"` |
| `IconButton` (`Button.tsx`) | `{% tessera_icon_button %}` | `@ui-sdk/react/button` | the icon-button look, `aria-label` (required) |
| `DialogCloseButton` (`Button.tsx`) | `{% tessera_dialog_close_button %}` | `@ui-sdk/react/button` | `icon-btn icon-btn-clear size-11`, `data-modal-close` |
| `Input`, `HiddenInput` (`Input.tsx`) | `components/text-field.html` | `@ui-sdk/react/input` (a native `<input>`); hidden is native | the field look, `aria-invalid:border-danger`, `inputmode` and `spellcheck` by type |
| `Textarea` (`Textarea.tsx`) | `components/textarea.html` | `@ui-sdk/react/textarea` | the field look; `components/MarkdownTextarea` wraps it for `markdown` |
| `Label`, `Legend`, `RequiredMark` (`Label.tsx`) | `components/label.html` | `@ui-sdk/react/label`; `<legend>` native | label look, `*` (`aria-hidden`) and "(required)" (`sr-only`) |
| `Field`, `FieldScope`, `HelpText`, `FieldError`, `FormErrors` (`Field.tsx`) | `{% tessera_field %}`, `render_help_text`, `render_errors`, `{% tessera_errors %}` | own context (`field-context.ts`) | `flex gap-y-0.5 not-last:mb-4`; ids `id_<name>`, `id_<name>_help`, `id_<name>_error` |
| `Select` (`Select.tsx`) | `{% select %}`, `render_select` | native `<select>` | the field look; `<optgroup>` for groups |
| `Stepper` (`Stepper.tsx`) | `components/stepper-field.html` | native `<input type="number">` between two `Pressable`s | `label` names the buttons ("Decrease: …"); `ariaLabel` names a stepper with no visible label (a ticket's "How many: …", ImportReview's hours and minutes) |
| `Combobox` (`Combobox.tsx`) | `{% tessera_combobox %}` | Django's own `@ui-sdk/web/combobox` custom elements and `combobox-chips.ts` | Django's markup, byte for byte |
| `Checkbox`, `CheckboxToggle`, `IconToggle` (`Checkbox.tsx`) | `components/checkbox-field.html`, `{% tessera_checkbox_toggle %}`, `{% tessera_icon_toggle %}` | native `<input type="checkbox">` | `accent-primary` box; `has-checked:` on the label |
| `CheckboxField` (`Checkbox.tsx`) | `{% tessera_field %}` of a checkbox (`render_checkbox_field`) | `Checkbox` in a `FieldScope` | the box with its label inline, then help text and error |
| `Radio`, `Swatch`, `ChoiceButton` (`Radio.tsx`) | `{% radio %}`, `{% tessera_swatch %}`, `components/choice-group.html` | native `<input type="radio">` | as Django |
| `ChoiceList`, `ChoiceOption` (`Radio.tsx`) | the plain list of `components/choice-group.html` (`{% tessera_field %}` of a `RadioSelect` or `CheckboxSelectMultiple`) | native radio or checkbox | `mt-2 space-y-1`; ids `id_<name>_<n>`; the `<fieldset>` and `Legend` around it are the page's |
| `ToggleButton` (`Toggle.tsx`) | a `<button aria-pressed>` a template writes by hand (the bookmark) | `@ui-sdk/react/toggle` | the caller's classes, `aria-pressed`, `data-pressed` |
| `Switcher` (`Switcher.tsx`) | `{% tessera_switcher %}` | native radios in a `role="radiogroup"` | `peer-checked:` segments |
| `ChoiceButtons` (`Switcher.tsx`) | `{% tessera_choice_buttons %}`, `{% tessera_choice_button %}` | `@ui-sdk/react/button` (`Pressable`), one submit button per choice | the switcher's track; `aria-pressed` on the current choice |
| `Range` (`Range.tsx`) | `{% tessera_range %}` | native `<input type="range">` | `data-range`, `--fill` |
| `HiddenFileInput` (`FileInput.tsx`) | a hidden `<input type="file" multiple>` a page's script fills (the cover designer's assets on `panel/event-settings.html`) | native | `id_<name>`, `hidden`, `tabIndex={-1}` |
| `Dropzone` (`FileInput.tsx`) | `render_file_input`, `components/file-dropzone.html` | native `<input type="file">`; its remove buttons are `Pressable` | `data-dropzone`, `data-state`, `data-dropzone-*` parts; `multiple` (Django's `MultiImageField`: the first file previewed, `name +n`, the total size), `inplace` (`INPLACE_DROPZONE_LOOK`), `required`; inside a `FieldScope` it takes the field's id, name, error and help |
| `FileField`, `FileHelp` (`FileInput.tsx`) | `{% tessera_field %}` of a file field, `render_file_help` | `Dropzone` in a `FieldScope` | label, dropzone with its error, the hint ending with the cover designer's link (`designer`) |
| `AvatarDropzone` (`FileInput.tsx`) | `components/avatar-dropzone.html` (`{% tessera_inplace %}` of an avatar-shaped file field) | native `<input type="file">` over the circle | `data-dropzone`, `data-state`; hover and focus overlay, solid border once a picture is set, the picked photo at once, its name and size `sr-only`, the error `id_<name>-error` |
| `Tabs`, `Tab`, `TabShell` (`Tabs.tsx`) | `{% tabs %}`, `{% tab %}`, `{% tab_shell %}` | Inertia `<Link role="tab">` | `tab-nav-scroll`, `tab-nav`, `tab-nav-link`, `aria-selected`, `tab-shell*` (`tabs.css`); a `Tab`'s `onClick` that calls `preventDefault()` switches a view in place instead of visiting (the event page's list and rooms views). `layouts/Panel.tsx`'s `TabShell` (the panel's tab row) is this one |
| `Table` (`Table.tsx`) | `{% tessera_table %}` | native `<table>` | `card overflow-hidden` or the flush wrapper |
| `Dialog`, `ConfirmDialog`, `dismissDialog` (`Dialog.tsx`) | `<dialog class="modal">`, `components/confirm-dialog.html`, `modal.ts`'s `dismissDialog` | native `<dialog>` | `modal`, `modal-capped`, `[open]`, `::backdrop`, `vt-page-live` (`modal.css`); without `open` the caller opens it through `ref` (an object or a callback ref; `useUrlDialog`), and Escape, the backdrop and `dismissDialog` close it with the exit motion; `onDismiss` replaces `dismissDialog` for a dialog that leaves in its own motion (the session dialog morphs back into its card) |
| `BottomSheet` (`BottomSheet.tsx`) | `{% bottom_sheet %}` | `bottom-sheet.ts` on a `<section>` | `bottom-sheet*`, `data-bottom-sheet`, `data-height`, `data-open` |
| `ActionDropdown`, `ActionDropdownItem`, `DisclosureMenu` (`ActionDropdown.tsx`) | `{% tessera_action_dropdown %}`, `{% tessera_action_dropdown_item %}`, `components/menu_surface.html`, a `data-menu` a template writes by hand | Django's `menu.ts` behaviour on a native button, and `menu-pin.ts`'s pinning of a panel a card would cut off | `data-menu*`, `aria-expanded`, `data-menu-visible`; an item's `onClick` runs on a link too; an open menu closes when an Inertia visit starts, as a page load closes it in Django; `DisclosureMenu` takes the hand-written menu's `rootClass`, `panelClass`, `haspopup` and `elevated={false}` (no `--shadow-elevated` where the template gives its own shadow) |
| `InfoPopover` (`InfoPopover.tsx`) | `components/info_popover.html` | `<details>` | `data-info-popover` |
| `MultiselectFilter` (`MultiselectFilter.tsx`) | `components/multiselect-filter.html` | native | as Django |
| `CopyChip` (`Copy.tsx`) | `{% tessera_copy_chip %}` | native button | `icon-btn`, the `data-[show]` bubble |
| `Copy` (`Copy.tsx`) | `{% tessera_copy %}`, `variant="button"` and `"menu-item"`, `origin` | `@ui-sdk/react/button` (`Pressable`) | `btn btn-secondary text-sm w-full` or the menu row; the children are its icon and label, then the bubble, which says "Copied!" for `copy.ts`'s 1.5 s and keeps the words through its fade; `onDone` runs when it goes (the encounter page's save prompt) |
| `DynamicField`, `VisibilityIcon`, `EyeIcon` (`DynamicField.tsx`) | `{% dynamic_field %}` (`components/dynamic-field.html`, `dynamic-field-label.html`), `visibility-icon.html`, `icon-eye.html` | `Input`, `Select`, `Checkbox`, `Label`, `Legend`, `components/WriteInChips` | one organizer-defined field by type (text, select, checkbox group, checkbox), its write-in, help and errors; ids `id_<key>`, `id_<key>_custom`, `_help`, `_error` |
| `LinkTile` (`LinkTile.tsx`) | `{% tessera_link_tile %}` | `<a>` | as Django |
| `inplaceLook`, `InplaceUnit` (`Inplace.tsx`) | `{% tessera_inplace %}`, `inplace_look` | a `bare` `Input`, `Textarea` or `Select` | the in-place look per shape |
| `Icon` (`../components/Icon.tsx`) | `{% icon %}` | `<svg>` | Heroicon paths |

Not here yet: `components/checkbox-tree.html` (the venue tree on
`pages/EventMaps.tsx` draws it with `Checkbox` and `Pressable`),
`components/visibility-badge.html`, `visibility-header.html` and
`visibility-legend.html` (a local `VisibilityHeader` in `pages/Propose.tsx`),
`components/event_card.html`, `_session_fact.html` (a local `Fact` in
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
- **`Stepper`**: Django's stepper is `@ui-sdk/web`'s number input, which repeats
  while a button is held; React's is a native `<input type="number">` between
  two `Pressable`s and steps once per press. `@ui-sdk/react/number-input` has
  the repeat; moving to it needs a pixel and a spec check of the ticket and
  import pages.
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
// Tessera's own layout: label, control, help text, error.
<Field
  name="email"
  label={t("Email")}
  help={t("We never show it.")}
  error={errors.email}
  required
>
  <Input type="email" />
</Field>

// A page whose Django template lays the field out by hand: the same wiring,
// the page's classes.
<FieldScope name="url" help={t("Copy it from the address bar.")} error={errors.url}>
  <Label bare className={labelClass}>{t("Address")}</Label>
  <Input bare className={inputClass} type="url" required />
  <HelpText bare className={helpClass} />
  <FieldError bare className={errorClass} />
</FieldScope>
```

Inside a `Field` or `FieldScope` the control takes `id="id_<name>"`, `name`,
`required`, `aria-invalid` while there is an error, and `aria-describedby`
naming the help text and the error that are on the page; the label points at it.
What the caller passes wins.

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
  `Pressable`, `IconButton`, `Input`, `Textarea`, `ChoiceButtons`, `Copy` and a
  `Dropzone`'s remove buttons. It names them by their accessible name.
- Not seen: `Select`, `Checkbox`, `Radio`, `Range`, the file input of `Dropzone`
  and `AvatarDropzone`, `Combobox` (native elements, or the web-component
  build). Exposing them takes a `definePrimitive` wrapper with an `agent` key
  around the native element; that is the next step, not a restyle.
- Left to the person: a `danger` `Button` and the buttons of a `ConfirmDialog`
  carry `data-agent-confirm`, and the registered `allow` refuses any step that
  needs confirming. A password `Input` is `data-agent-secret`.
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

## Migrating a file (phase 2)

State now: no raw control is left in any file (`tessera-lint: 0 raw controls`);
237 `bare` looks remain, each a Django template that hand-writes the control.
`scripts/tessera-allowlist.txt` still names 27 files that have none left, and
the lint says so for each; deleting those lines is the next commit there. Read
`pages/Report.tsx`, `pages/Panel/Tracks.tsx` and `pages/Board/Create.tsx` first,
then a migrated page of the kind you are working on.

### Raw pattern → component

| Raw | Tessera |
| --- | --- |
| `<button type="submit" className="btn btn-primary px-4 py-2 text-sm">` | `<Button fullWidthMobile={false}>` (add `variant`, `disabled`, `name`, `value` as they were) |
| the same with `max-md:w-full` | `<Button>` |
| `className="btn btn-secondary"` and nothing else | `<Button variant="secondary" size="btn">` |
| `px-3 py-1.5 text-xs gap-1.5 rounded-xl` / `px-6 py-3 text-base` | `size="sm"` / `size="lg"` |
| `<a className="btn …"><Icon …/><span className="btn-label">…` | `<Button href={…} icon={…}>` |
| any other `<button>` (row action, card, chip remove) | `<Pressable className="…same classes…">` |
| `<button aria-label=…><Icon/></button>` with `icon-btn …` classes | `<IconButton bare className="…" icon={…} label={…}>` |
| `<input type="hidden">` | `<HiddenInput>` |
| `<label htmlFor>` + `<input>` + help `<p>` + error `<p>` | `<FieldScope name help error>` with `<Label bare>`, `<Input bare>`, `<HelpText bare>`, `<FieldError bare>`, each keeping the page's classes; or `<Field>` when the classes are Tessera's own (compare with `Input.tsx`'s `LOOK`) |
| `<select>` / `<textarea>` | `<Select bare className>` / `<Textarea bare className>` (drop `bare` when the classes equal the component's `LOOK`) |
| `<input type="checkbox">` / `type="radio"` | `<Checkbox bare className>` / `<Radio bare className>`; `sr-only peer` radios in a pill row are `Switcher` or `ChoiceButton` |
| `<input type="range">` / `type="file"` | `<Range>` / `<Dropzone>` |
| `<dialog className="modal …">` with `showModal()`/`close()` in an effect | `<Dialog open onClose labelledBy className="…size…">`; delete the effect and the `onCancel`/`onClick` handlers |
| `<legend>` | `<Legend bare className>` |
| a local `function Field`/`FieldError` helper | delete it; use `FieldScope` and its parts |

### Traps

- Tessera's `md` `Button` stretches on a phone (`max-md:w-full`) and a
  hand-written `btn … px-4 py-2 text-sm` does not: pass
  `fullWidthMobile={false}`, or pixels differ at 390px.
- `Button` wraps its label in `.btn-label`; do not also write the span.
- Inside a `FieldScope` do not pass `id`, `name`, `aria-invalid` or
  `aria-describedby` for the field's own help and error: the scope adds them,
  and a hand-written `aria-describedby` is kept and then listed twice. The help
  id is `id_<name>_help` (some pages wrote `_helptext`).
- `HelpText` and `FieldError` draw only when the scope has `help` / `error`; an
  error for a group (radios) goes in a `FieldScope` of its own under the
  `fieldset`.
- A `<dialog>`'s content must not change in the render that closes it: the exit
  animation snapshots it. `ConfirmDialog` keeps its last message for that
  reason.
- `ConfirmDialog` is a native `<dialog>` now and stays in the DOM while shut; a
  spec that counts dialogs or reads text must look for visible ones (none needed
  changing so far).
- The commit hook runs `oxfmt` and `oxlint` on staged files: run `aube exec
  --no-install oxfmt <files>` from the repo root, and remove imports the
  migration orphaned (`Icon`, icon names), or the commit is refused.
- Controls inside HTML strings (`cover-designer/*.html`, `Combobox.tsx`) are not
  JSX; leave them.
- Django's side of `npm run pixels`/`motion` needs
  `src/ludamus/static/vendor/htmx.min.js` (git-ignored; copy it from a checkout
  that has it) and `src/ludamus/client` built (`npx vite build` there). The
  pixel numbers recorded so far were taken without htmx on Django.

### Checking one file

```sh
cd laravel-rust
# first delete the file's line from scripts/tessera-allowlist.txt
node scripts/tessera-lint.mjs
npm run types:check
npm run build:ssr
npm run pixels -- --roles <role> --langs en,pl --viewports 1280x800,390x844 /the/page
# compare each ratio with the same command run before the change: it must not rise
# when the file has a dialog, menu, sheet or flash
npm run motion
# the specs that cover the page: grep tests/e2e/tests for its URL or copy
mise run rust:e2e -- <specs>
```

### Batches

All done; what was in each:

- **easy, mechanical**: the panel list pages, `pages/Profile/*`, `pages/Staff/*`
  (`Cases`: tabs, fields, errors, buttons), the small components.
- **medium**: the panel forms (local `Field` helpers replaced by `FieldScope`),
  `Panel/EventSettings` (its hidden asset input is `HiddenFileInput`), the
  sphere forms, `Profile/Edit`, `PersonalFields`, `SessionEditFields`.
- **hard**: `event/Filters.tsx` (view tabs are `Tab`s that switch in place),
  `SessionDialog.tsx` (`Dialog` with `onDismiss` keeps the morph),
  `Profile/Parties.tsx` and `PartyDetail.tsx` (`Dialog`, `Field`,
  `DisclosureMenu`), `Panel/Venues.tsx`, `Facilitators.tsx`,
  `ProposalDetail.tsx`, `Proposals.tsx` (ui-sdk alert-dialog and the hand menus
  moved to `ConfirmDialog`, `DisclosureMenu` and `ActionDropdown`; `Table`;
  links to `Button href visit`), `layouts/Shell.tsx` (theme radios, sound
  `IconToggle`, `Pressable`s), `layouts/Panel.tsx` (Tessera's `TabShell`,
  sidebar `Pressable`s, the event selector), `pages/Design.tsx` (every
  component of Django's `design.html` that Tessera has), `command-menu/menu.tsx`,
  the timetable grid, room lanes and venue tree.

Left: the stale allowlist lines; the `bare` looks (move a Django template to its
Tessera tag, then drop `bare` on both sides); the components under "Not here
yet"; the `Stepper` repeat.

### Not done in phase 1

- Accessibility specs under `tests/e2e/tests` (label/error wiring, focus
  return): not written.
- `origin/laravel-rust` not merged since 459627ebf; its `RequiredMark` component
  should become this folder's `RequiredMark` (`Label.tsx`).
- `cargo test`, Clippy and `scripts/lint.sh` as a whole were not run (no Rust
  changed; the disk had about 1 GB free). The whole Playwright suite was not
  run, only the slice's specs.
- `session-tags.css` and `filters.css` differ from Django's by a stale comment
  path; copying Django's comment is a safe one-line change each (then update the
  pins in `scenarios.mjs`).
