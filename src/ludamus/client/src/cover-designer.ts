/**
 * The "Design a cover" link under a cover dropzone (components/cover-designer.html).
 *
 * The designer and its GPU code (TypeGPU) are most of a megabyte, and most
 * people who see the link never open it. So this entry only listens: the
 * designer downloads when the pointer or keyboard focus reaches the link, and
 * opens on the click.
 */
import { pushFlash } from "./flash";

type DesignerModule = typeof import("./cover-designer/designer");

const TRIGGER = "[data-cover-designer-open]";

let loading: Promise<DesignerModule> | undefined;

/** Starts the download once; a failed one is forgotten, so the next try starts over. */
const load = (): Promise<DesignerModule> => {
  loading ??= import("./cover-designer/designer").catch((error: unknown) => {
    loading = undefined;
    throw error;
  });
  return loading;
};

const triggerOf = (event: Event): HTMLElement | null =>
  event.target instanceof Element ? event.target.closest<HTMLElement>(TRIGGER) : null;

const warm = (event: Event): void => {
  if (triggerOf(event)) load().catch(() => null);
};

document.addEventListener("pointerover", warm);
document.addEventListener("focusin", warm);

document.addEventListener("click", (event) => {
  const trigger = triggerOf(event);
  const inputId = trigger?.dataset.coverDesignerOpen;
  if (!inputId) return;
  load().then(
    ({ openDesigner }) => openDesigner(inputId),
    (error: unknown) => {
      console.error("cover designer: did not load", error);
      pushFlash("error", trigger.dataset.messageLoadFailed ?? "");
    },
  );
});
