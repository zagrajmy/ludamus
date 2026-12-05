const SCRUBBING = "is-scrubbing";

const shownLinks = (rail: HTMLElement) =>
  [
    ...rail.querySelectorAll<HTMLAnchorElement>("[data-schedule-rail-hour]"),
  ].filter((link) => link.hidden === false);

const linkAtY = (rail: HTMLElement, clientY: number) => {
  let nearest: HTMLAnchorElement | undefined;
  let nearestDistance = Number.POSITIVE_INFINITY;

  for (const link of shownLinks(rail)) {
    const rect = link.getBoundingClientRect();
    const distance = Math.abs(rect.top + rect.height / 2 - clientY);

    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = link;
    }
  }

  return nearest;
};

const scrollToLink = (link: HTMLAnchorElement) => {
  const id = link.getAttribute("href")?.slice(1) ?? "";

  const target =
    id === "" ? null : document.querySelector(`#${CSS.escape(id)}`);

  target?.scrollIntoView({ behavior: "auto", block: "start" });
};

export const startScheduleRail = (rail: HTMLElement, signal: AbortSignal) => {
  let scrubPointer: number | undefined;
  let landed: HTMLAnchorElement | undefined;
  let swallowClick = false;

  const scrubTo = (clientY: number) => {
    const link = linkAtY(rail, clientY);

    if (link !== undefined && link !== landed) {
      landed = link;
      scrollToLink(link);
    }
  };

  rail.addEventListener(
    "pointerdown",
    (event) => {
      if (
        (event.pointerType === "mouse" && event.button !== 0) ||
        scrubPointer !== undefined
      ) {
        return;
      }

      scrubPointer = event.pointerId;
      landed = undefined;
    },
    { signal }
  );

  globalThis.addEventListener(
    "pointermove",
    (event) => {
      if (event.pointerId !== scrubPointer) {
        return;
      }

      rail.classList.add(SCRUBBING);
      swallowClick = true;
      scrubTo(event.clientY);
    },
    { signal }
  );

  const endScrub = (event: PointerEvent) => {
    if (event.pointerId !== scrubPointer) {
      return;
    }

    scrubPointer = undefined;
    rail.classList.remove(SCRUBBING);
    setTimeout(() => {
      swallowClick = false;
    }, 0);
  };

  globalThis.addEventListener("pointerup", endScrub, { signal });
  globalThis.addEventListener("pointercancel", endScrub, { signal });

  rail.addEventListener(
    "click",
    (event) => {
      if (swallowClick) {
        swallowClick = false;
        event.preventDefault();
        event.stopPropagation();
      }
    },
    { capture: true, signal }
  );

  signal.addEventListener(
    "abort",
    () => {
      rail.classList.remove(SCRUBBING);
    },
    { once: true }
  );
};
