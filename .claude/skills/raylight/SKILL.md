---
name: raylight
description: >-
  Use Raylight's HTML design canvas to explore, prototype, review, or iterate
  Zagrajmy screens and interaction states before changing production code.
  Load when asked for Raylight, visual design alternatives, or a clickable
  product-design prototype. Complements the product-design skill; does not
  replace it or the tessera design system.
---

# Raylight product design

Raylight is a collaborative design surface, not a second frontend. Keep
Django templates, tessera, Tailwind and the product-design skill authoritative.
Use the canvas for feedback on meaningful design decisions, not as a required
stop for every small UI fix.

## Connect

See [local development](../../../docs/LOCAL_DEV.md#raylight-product-design)
and the vendor [screen guide](https://www.raylight.app/docs/screens) and
[MCP docs](https://www.raylight.app/mcp/docs).

1. Confirm the MCP server is available and authenticated. Call
   `get_editor_status`; use `list_projects` if the intended project is unclear.
   Ask the user to open the intended design project in their browser. Do not
   edit whichever project happens to be open if its identity is uncertain.
2. Read the connected project's overview and editor capabilities. Consult
   `get_op_reference` for current edit schemas; do not guess fields or IDs.
3. If the editor is unavailable, report the blocker. An explicit Raylight
   request is not fulfilled by a local HTML mockup. For ordinary UI work,
   continue with the normal product-design workflow if Raylight is optional.

## Design loop

1. Read [product-design](../product-design/SKILL.md), its relevant references,
   and the affected templates and tessera components. Identify the user's job,
   success signal, constraints and materially different reachable states.
2. For an existing page, inspect the real app first. Run `mise tasks` and use
   the local development workflow; get the current origin with
   `mise run control-ludamus -- base-url`. Use seeded demo data only. Compare
   with the live local `/design/` gallery when choosing components.
3. Inspect the existing canvas before editing. Create a baseline screen if
   needed and separate, named alternatives only where they test different
   product decisions. Keep existing work intact. For a new flow, begin with
   the smallest useful screen rather than an invented generic dashboard.
4. Send self-contained rendered HTML/CSS (not raw Django template tags or
   unresolved Tailwind utilities) using `apply_edits` with `create_screen`
   or the appropriate screen operation. Match actual tessera markup, tokens,
   typography, density and Polish copy. Include only the CSS/assets needed;
   use synthetic content and omit scripts, form submissions and external
   trackers from standalone prototypes.
5. Read screens with `get_screen` or `read_screen_nodes`. Apply targeted
   operations such as `set_screen_styles` and `set_screen_text` using real
   node IDs. Represent keyboard focus, hover/pressed states, narrow/wide
   layouts and applicable loading, empty, error and permission states.
   Link screens for a clickable flow if supported by the current editor.
6. Verify each meaningful alternative using `render_stills` with
   `compId: "canvas"` and `regionScreenId`, and `measure_screen` when layout
   needs checking. Fix clipping and hierarchy problems, then render again.
   Return the project link, screen names, tradeoffs and recommendation.
   Keep concept exploration separate from implementation unless requested.

## Back to code

Linked-screen capture/writeback is documented as coming in the next CLI
release. Check the installed CLI's `raylight screen --help` before using it;
do not install or rely on unreleased commands. If available, read
`raylight screen guide`, capture a local demo page and inspect
`raylight screen changes <screenId>` before applying anything. Verify
Django template support and source mapping first. Never apply a bulk
generated patch blindly; inspect the Git diff and preserve tessera APIs,
template logic, translation tags and semantic HTML.

Otherwise translate the accepted canvas changes into the existing Django
templates and components manually. Raylight HTML is a design reference, not
production source. Do not add a React frontend or Raylight runtime dependency.

Use the product-design verification checklist, relevant E2E specs and
`mise run shots -- <paths>` for actual implementation PRs. A canvas render
does not establish accessibility, functional correctness or implementation
fidelity.

## Boundaries

- Never upload production user/event data, credentials, cookies, auth state,
  environment files, private assets or unrelated source. Inspect captured
  HTML/CSS and asset URLs before transferring them to the external service.
- Keep edits confined to the intended project and screens. Ask before
  overwriting existing designs, publishing or changing sharing.
- No video productions, paid operations or motion work unless explicitly
  requested. This is a product-design workflow.
