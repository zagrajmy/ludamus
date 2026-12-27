---
name: product-design
description: >-
  Use before designing, changing, or reviewing Ludamus UI, including Rust/React
  pages, Django templates, Tessera controls, forms, navigation, and copy.
---

# Product design for Ludamus

Identify who is using the screen, what they need to do, what gets in their
way, and how to tell the change worked. Preserve familiar behavior and remove
redundant choices, clicks, and copy. Keep navigation, filters, and sorting
distinct. Give a single valid choice a sensible default.

## Use the page's stack

- **Rust/React** (`laravel-rust/`). Reuse [React Tessera](../../../laravel-rust/resources/js/tessera/README.md)
  controls. Follow [ui-sdk](../ui-sdk/SKILL.md) when building on its primitives.
  Use the page's `translator` for copy. Run `npm run types:check` and
  `npm run lint:tessera` in `laravel-rust/`. Regenerate the shared Polish
  catalog with `npm run catalog` after translation changes.
- **Django** (`src/ludamus/templates/`). Follow [Tessera patterns](references/patterns.md)
  and the `/design/` gallery. Use the existing form, field, button, icon, and
  table tags. Wrap strings in `{% translate %}` or `{% blocktranslate %}`.
  Run `mise run lint:ast-grep` and `mise run lint:impeccable`.

## Visual exploration in Raylight

For explicit Raylight requests, clickable prototypes, or substantial visual
alternatives where canvas feedback would help, load the
[raylight skill](../raylight/SKILL.md). Raylight is optional for routine fixes
and never supersedes Tessera or the verification checklist.

## Verification checklist

Check the parts the task affects. Report what you verified and any gaps.

- Make the primary action clear. Use links for navigation and buttons for
  actions. Label inputs and icon buttons. Check keyboard order and focus.
- Exercise [reachable states](references/reachable-states.md), including loading,
  empty results, validation, errors, permission limits, and destructive confirmation.
- Use [specific action labels](references/copy.md) and explain how to recover
  from errors. Translate accessible names too. Check [Polish terminology](../../../src/ludamus/locale/CLAUDE.md)
  and run `mise run messages-check` for catalog changes.
- For visual changes, refine hierarchy, spacing, and alignment. Use Tailwind
  utilities. Check [interface quality](references/interface-quality.md) at
  compact and wide widths with long content. Include PR screenshots from
  `mise run shots -- <paths>` against the relevant app.
- Run the affected browser specs. In reviews, cite `file:line`, describe
  the impact on the user, and distinguish enforceable rules from judgment calls.

## Decision hierarchy

Start with the user's requirements and verified behavior. Then consult repo
guidance and lint rules, [recorded decisions](references/exemplars.md), nearby
shipped pages, and finally [UX principles](../lawful-ux/SKILL.md). Examples
using Django tags describe the design intent for React pages.

If a decision is missing, make the smallest reasonable choice and record the
[open question](references/coverage-gaps.md). Capture recurring feedback in
a lint rule when reliable, a reference when context matters, or an exemplar
when a shipped change illustrates the decision.
