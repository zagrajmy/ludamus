/**
 * Keeps a Tessera slider's filled track (components/range-input.html, from
 * {% tessera_range %}) up to its value. The page renders it filled to its
 * starting value; this follows it as it moves. A script that sets a slider's
 * value itself calls `paintRange`, since that fires no `input` event.
 */
export const paintRange = (slider: HTMLInputElement): void => {
  const low = Number(slider.min || 0);
  const high = Number(slider.max || 100);
  const share = high > low ? (Number(slider.value) - low) / (high - low) : 1;
  slider.style.setProperty("--fill", `${Math.min(Math.max(share, 0), 1) * 100}%`);
};

document.addEventListener("input", (event) => {
  const slider = event.target;
  if (slider instanceof HTMLInputElement && slider.dataset.range !== undefined) paintRange(slider);
});
