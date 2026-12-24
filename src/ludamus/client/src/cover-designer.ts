import { pushFlash } from "./flash";

type DesignerModule = typeof import("./cover-designer/designer");

const TRIGGER = "[data-cover-designer-open]";

let loading: Promise<DesignerModule> | undefined;

const load = () => {
  loading ??= import("./cover-designer/designer").catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
};

const triggerOf = (event: Event) =>
  event.target instanceof Element ? event.target.closest<HTMLElement>(TRIGGER) : null;

const warm = (event: Event) => {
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
    (error) => {
      console.error("cover designer: did not load", error);
      pushFlash("error", trigger.dataset.messageLoadFailed ?? "");
    },
  );
});
