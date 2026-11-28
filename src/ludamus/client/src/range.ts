/**
 * Keeps a Tessera slider's filled track (components/range-input.html, from
 * {% tessera_range %}) up to its value: on load, after an htmx swap, and as
 * it moves. A script that sets a slider's value itself calls `paintRange`,
 * since that fires no `input` event.
 */
const isRange = (element: unknown): element is HTMLInputElement =>
  element instanceof HTMLInputElement && element.dataset.range !== undefined;

export const paintRange = (slider: HTMLInputElement): void => {
  const low = Number(slider.min || 0);
  const high = Number(slider.max || 100);
  const share = high > low ? (Number(slider.value) - low) / (high - low) : 1;
  slider.style.setProperty("--fill", `${Math.min(Math.max(share, 0), 1) * 100}%`);
};

const paintWithin = (root: ParentNode): void => {
  for (const slider of root.querySelectorAll("input[data-range]")) {
    if (isRange(slider)) paintRange(slider);
  }
};

paintWithin(document);
document.addEventListener("htmx:load", (event) => {
  const { target } = event;
  if (isRange(target)) paintRange(target);
  else if (target instanceof Element) paintWithin(target);
});
document.addEventListener("input", (event) => {
  if (isRange(event.target)) paintRange(event.target);
});
