// The animated controls `npm run motion` opens and closes on Django and on this server. A
// scenario is a page, who looks at it and how wide, and phases of steps; "load" is the phase
// before the first step. A step is one of pixels/side.mjs's (`click` by role and name, `press`,
// `goto`, `submitAsIs`) or `clickCss`, for a control whose name differs per seed.
//
// `scope` is a selector: only animations on elements inside a match count (and the root's view
// transition pseudo-elements), so a hover on a button elsewhere is not compared. `load: true`
// also compares what animates as the page arrives; `anyPhase` ignores which phase it ran in.
// `roleless` leaves the role out of a target's description, `known` says why a difference is
// expected (it is printed, and does not fail the run).
// `css` names the stylesheet (or the Tailwind classes) the motion comes from, for the report.

const PANEL = "/panel/event/sunhaven-festival";
const PHONE = "390x844";
const DESK = "1280x800";

export const SCENARIOS = [
  {
    css: "modal.css: .modal[open] transition and @starting-style, ::backdrop, modal-close-out",
    id: "dialog",
    known:
      "pages/Profile/Parties.tsx still writes its <dialog> by hand and shuts it with close(); Tessera's Dialog leaves through the view transition (the alert-dialog scenario). Drop this line when that page is migrated",
    phases: [
      {
        name: "open",
        steps: [{ do: "clickCss", selector: '.bottom-sheet a[aria-haspopup="dialog"]:visible' }],
      },
      { name: "close", steps: [{ do: "press", key: "Escape" }] },
    ],
    role: "player",
    scope: "dialog",
    url: "/crowd/profile/parties/",
    viewport: DESK,
  },
  {
    css: "modal.css: .modal[open] on dialog[role=alertdialog] (components/confirm-dialog.html)",
    id: "alert-dialog",
    scope: "dialog, [role=alertdialog]",
    phases: [
      { name: "open", steps: [{ do: "click", name: "Delete", role: "button" }] },
      { name: "close", steps: [{ do: "press", key: "Escape" }] },
    ],
    role: "organizer",
    url: `${PANEL}/tracks/`,
    viewport: DESK,
  },
  {
    css: "app.css: .bottom-sheet (slide-up on load, slide-down on close), .bottom-sheet-backdrop",
    id: "bottom-sheet",
    roleless: true,
    load: true,
    scope: ".bottom-sheet, .bottom-sheet-backdrop",
    phases: [
      {
        name: "close",
        steps: [
          {
            do: "clickCss",
            selector: "#profile-sheet .bottom-sheet-close, .bottom-sheet .bottom-sheet-close",
          },
        ],
      },
    ],
    role: "player",
    url: "/crowd/profile/parties/",
    viewport: PHONE,
  },
  {
    css: "components/menu_surface.html: data-[menu-visible] transition (opacity, scale, translate, filter)",
    id: "menu",
    scope: "#navbar-profile-panel",
    phases: [
      {
        name: "open",
        steps: [{ do: "hoverCss", selector: '[aria-controls="navbar-profile-panel"]' }],
      },
      { name: "close", steps: [{ do: "leave" }] },
    ],
    role: "player",
    url: "/",
    viewport: DESK,
  },
  {
    css: "combobox.css: ui-combobox-content (data-open / data-closed)",
    id: "combobox",
    scope: "ui-combobox",
    phases: [
      { name: "open", steps: [{ do: "clickCss", selector: 'ui-combobox input[type="text"]' }] },
      { name: "close", steps: [{ do: "press", key: "Escape" }] },
    ],
    role: "player",
    url: "/board/create/",
    viewport: DESK,
  },
  {
    css: "tabs.css: .tab-nav-scroll; tab links' transition-colors",
    id: "tabs",
    known:
      "this server switches tabs in place, so the tab that becomes selected runs its transition-colors; Django loads a new page, where nothing transitions",
    scope: ".tab-nav-scroll",
    phases: [
      {
        name: "switch",
        steps: [{ do: "clickCss", selector: '[role="tab"][aria-selected="false"]' }],
      },
    ],
    role: "organizer",
    url: `${PANEL}/cfp/`,
    viewport: DESK,
  },
  {
    css: "panel-sidebar.css and app.css: the panel's sidebar folding to icons",
    id: "panel-sidebar",
    phases: [
      { name: "fold", steps: [{ do: "click", name: "Toggle sidebar", role: "button" }] },
      { name: "unfold", steps: [{ do: "click", name: "Toggle sidebar", role: "button" }] },
    ],
    role: "organizer",
    scope: "aside, nav, #sidebar, .panel-sidebar",
    url: `${PANEL}/`,
    viewport: DESK,
  },
  {
    css: "components/info_popover.html: <details>, no transition",
    id: "popover",
    scope: "details[data-info-popover]",
    phases: [
      {
        name: "open",
        steps: [{ do: "clickCss", selector: "details[data-info-popover] > summary" }],
      },
      {
        name: "close",
        steps: [{ do: "clickCss", selector: "details[data-info-popover] > summary" }],
      },
    ],
    role: "organizer",
    url: `${PANEL}/bans/`,
    viewport: DESK,
  },
  {
    css: "app.css: flash messages (components/flash-message.html)",
    id: "toast",
    anyPhase: true,
    scope: "[role=status], [role=alert], .flash-message, [data-flash]",
    phases: [{ name: "saved", steps: [{ do: "submitAsIs" }] }],
    role: "player",
    url: "/crowd/profile/",
    viewport: DESK,
  },
];

// Stylesheets in resources/css that are copies of Django's (src/ludamus/client/src) and are
// allowed to differ from it, with the reason. `pin` is the SHA-256 of Django's file, a NUL and
// this server's file, so a further change to either fails until someone looks.
export const KNOWN_CSS_DIFFERENCES = {
  "filters.css": {
    pin: "330c389232996579c1f967463c974abed6a3e1488d2635d49ddf2551c65f91d7",
    reason:
      "carries the .app-scroll lock for the filter sheet, which Django keeps in index.css; one comment names the template's old path",
  },
  "room-lanes.css": {
    pin: "58364e4dcd80eaa556fa73887adb88b0b8031a39778dbdea428e5c2a40a37b5a",
    reason:
      "adds content-visibility rules for tiles off screen, which only this server's grid sets",
  },
  "session-tags.css": {
    pin: "857c4b488646663667ddf27383405a519b49933e5227205894ea48acefccbc23",
    reason: "one comment names the template's old path",
  },
};
