/**
 * Files dragged onto the cover designer. Anywhere in the dialog they are taken
 * in, so the browser does not open them in place of the page; dropped on the
 * preview, the drop point says where they go. The preview rings while a file
 * hovers over it.
 */
import { type Point } from "./geometry";
import { canvasPoint } from "./stage";

const carriesFiles = (event: DragEvent): boolean =>
  event.dataTransfer?.types.includes("Files") ?? false;

const within = (element: Element, target: EventTarget | null): boolean =>
  target instanceof Node && element.contains(target);

export const wireDrop = (
  dialog: HTMLElement,
  preview: HTMLElement,
  take: (files: File[], at?: Point) => void,
): void => {
  const canvas = preview.querySelector<HTMLCanvasElement>("[data-cover-designer-words]")!;
  const ring = (on: boolean): void => {
    preview.dataset.dropping = String(on);
  };
  dialog.addEventListener("dragover", (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    ring(within(preview, event.target));
  });
  preview.addEventListener("dragleave", (event) => {
    if (!within(preview, event.relatedTarget)) ring(false);
  });
  const pointOf = (event: DragEvent): Point | undefined =>
    within(preview, event.target) ? canvasPoint(canvas, event) : undefined;
  dialog.addEventListener("drop", (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    ring(false);
    take([...(event.dataTransfer?.files ?? [])], pointOf(event));
  });
};
