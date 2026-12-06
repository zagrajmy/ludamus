import {
  bookmarkOutline,
  bookmarkSolid,
} from "../../../../ui/bookmark-icons.js";
import type { IconData } from "../../../../ui/icon.js";

const SVG = "http://www.w3.org/2000/svg";

const CORAL = ["text-coral-600", "dark:text-coral-400"];

const drawIcon = (svg: SVGElement, data: IconData) => {
  const isOutline = data.variant === "outline";
  svg.setAttribute("fill", isOutline ? "none" : "currentColor");

  if (isOutline) {
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.5");
  } else {
    svg.removeAttribute("stroke");
    svg.removeAttribute("stroke-width");
  }

  svg.replaceChildren(
    ...data.paths.map((path) => {
      const element = document.createElementNS(SVG, "path");
      element.setAttribute("d", path.d);

      if (path.clipRule !== undefined) {
        element.setAttribute("clip-rule", path.clipRule);
      }

      if (path.fillRule !== undefined) {
        element.setAttribute("fill-rule", path.fillRule);
      }

      if (isOutline) {
        element.setAttribute("stroke-linecap", "round");
        element.setAttribute("stroke-linejoin", "round");
      }

      return element;
    })
  );
};

const surfacesOf = (sessionId: number) =>
  document.querySelectorAll<HTMLElement>(
    `#schedule-region .session[data-session-id="${String(sessionId)}"]`
  );

export const patchBookmark = (
  options: Readonly<{ bookmarked: boolean; count: number; sessionId: number }>
) => {
  const { bookmarked, count, sessionId } = options;

  for (const toggle of document.querySelectorAll<HTMLElement>(
    `[data-bookmark-toggle][data-session-id="${String(sessionId)}"]`
  )) {
    toggle.setAttribute("aria-pressed", bookmarked ? "true" : "false");

    for (const token of CORAL) {
      toggle.classList.toggle(token, bookmarked);
    }

    const svg = toggle.querySelector("svg");

    if (svg !== null) {
      drawIcon(svg, bookmarked ? bookmarkSolid : bookmarkOutline);
    }

    const badge = toggle.querySelector("[data-bookmark-count]");

    if (badge !== null) {
      badge.textContent = String(count);
      badge.classList.toggle("hidden", count === 0);
    }
  }

  for (const surface of surfacesOf(sessionId)) {
    surface.dataset.bookmarked = bookmarked ? "true" : "false";
  }
};

const CARD_ENROLLED = ["ring-2", "ring-coral-400"];

const COMPACT_ENROLLED = ["bg-coral-50/60", "dark:bg-coral-950/40"];

export const patchSeat = (
  options: Readonly<{
    enrolled: boolean;
    enrolledLabel: string;
    sessionId: number;
    spotsLabel: string;
    waiting: boolean;
  }>
) => {
  for (const surface of surfacesOf(options.sessionId)) {
    surface.dataset.userEnrolled = options.enrolled ? "true" : "false";
    surface.dataset.userWaiting = options.waiting ? "true" : "false";

    const tokens =
      surface.closest("[data-compact-schedule]") === null
        ? CARD_ENROLLED
        : COMPACT_ENROLLED;

    for (const token of tokens) {
      surface.classList.toggle(token, options.enrolled);
    }

    for (const spots of surface.querySelectorAll("[data-spots-left]")) {
      spots.textContent = options.spotsLabel;
    }

    for (const count of surface.querySelectorAll("[data-enrolled-count]")) {
      count.setAttribute("aria-label", options.enrolledLabel);
    }
  }
};
