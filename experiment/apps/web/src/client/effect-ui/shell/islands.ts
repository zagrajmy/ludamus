import { Option } from "effect";
import type { Html } from "effect/ui/html";

import type { ShellFlags } from "../../shell/flags.js";

export const islandNames = [
  "viewer-menus",
  "flashes",
  "theme",
  "consent",
  "page",
  "panel-sidebar",
  "panel-opener",
  "panel-tools",
  "panel-confirm",
  "timetable",
  "proposal-filters",
  "proposal-menu",
  "proposal-tools",
  "proposal-track",
  "panel-form",
  "event-settings",
  "proposal-settings",
  "space-tree",
  "sphere-settings",
  "facilitator-form",
  "proposal-form",
  "enroll-form",
  "offer-actions",
  "accept-form",
  "panel-filters",
  "event-calendar",
  "event-schedule",
  "wizard",
] as const;

export type IslandName = (typeof islandNames)[number];

export const islandStateId = (name: IslandName) => `island-state-${name}`;

export const IslandSlot = <M>(h: Html.H<M>, name: IslandName) =>
  h.div.class("contents").attr("data-island", name);

export const islandSlotMarkup = (name: IslandName) =>
  `<div class="contents" data-island="${name}"></div>`;

export const shellIslandsOf = (shell: ShellFlags) => ({
  consent: shell.analyticsEnabled,
  flashes: shell.flashes.length > 0,
  theme: true,
  viewerMenus: Option.isSome(shell.viewer),
});
