const rosterPanes = (root: ParentNode) => {
  if (root instanceof HTMLElement && root.matches("[data-roster]")) return [root];
  return root.querySelectorAll<HTMLElement>("[data-roster]");
};

const numberPane = (pane: HTMLElement) => {
  let position = 1;
  for (const badge of pane.querySelectorAll<HTMLElement>(
    "[data-waiting-list-row] [data-waiting-position]",
  )) {
    const n = position++;
    badge.textContent = String(n);
    const label = badge.dataset.positionLabel;
    if (label) badge.setAttribute("aria-label", `${label} ${n}`);
  }
};

export const numberWaitingPositions = (root: ParentNode) => {
  for (const pane of rosterPanes(root)) numberPane(pane);
};
