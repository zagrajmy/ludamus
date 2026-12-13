// Django's `menu.ts` pinning: a menu panel sits `absolute` under its trigger, so a rounded card
// that hides its overflow cuts off whatever reaches past its edge: on a phone, a list's last
// "⋯" menu loses its bottom items. Such a panel moves to the top layer as a popover, pinned at
// the spot it already occupies, and lifts above the trigger when it would run past the bottom
// of the screen. A pinned panel no longer follows the page, so a scroll outside it or a resize
// closes it.

const clippedBy = (panel: HTMLElement): boolean => {
  const box = panel.getBoundingClientRect();
  for (let node = panel.parentElement; node; node = node.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(node);
    if (![overflowX, overflowY].some((value) => value === "hidden" || value === "clip")) continue;
    const edge = node.getBoundingClientRect();
    if (
      box.bottom > edge.bottom ||
      box.top < edge.top ||
      box.right > edge.right ||
      box.left < edge.left
    ) {
      return true;
    }
  }
  return false;
};

/** Pins an open panel the page would cut off; the returned function undoes it. */
export function pinIfClipped(
  panel: HTMLElement,
  button: HTMLElement,
  close: () => void,
): () => void {
  if (!clippedBy(panel)) return () => undefined;
  const box = panel.getBoundingClientRect();
  const trigger = button.getBoundingClientRect();
  const top = box.bottom > window.innerHeight ? Math.max(0, trigger.top - box.height) : box.top;
  const pinned: Record<string, string> = {
    background: "transparent",
    border: "0",
    color: "inherit",
    inset: "auto",
    left: `${box.left}px`,
    margin: "0",
    overflow: "visible",
    padding: getComputedStyle(panel).padding,
    position: "fixed",
    top: `${top}px`,
    translate: "none",
    width: `${box.width}px`,
  };
  Object.assign(panel.style, pinned);
  panel.popover = "manual";
  panel.showPopover();
  const detach = (event: Event) => {
    if (event.target instanceof Node && panel.contains(event.target)) return;
    // NOTE: a manual popover hands focus back to nobody when it hides.
    if (panel.contains(document.activeElement)) button.focus({ preventScroll: true });
    close();
  };
  document.addEventListener("scroll", detach, { capture: true, passive: true });
  window.addEventListener("resize", detach, { passive: true });
  return () => {
    document.removeEventListener("scroll", detach, { capture: true });
    window.removeEventListener("resize", detach);
    if (panel.matches(":popover-open")) panel.hidePopover();
    panel.removeAttribute("popover");
    for (const property of Object.keys(pinned)) panel.style.removeProperty(property);
  };
}
