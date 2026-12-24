import type { Point } from "./geometry";

/**
 * Where a drop landed: the "Your image" tile, elsewhere in the dialog, or the
 * preview, with the point as shares of its width and height, so a resize while
 * the file decodes does not move it.
 */
export type DropZone = { share: Point; zone: "preview" } | { zone: "dialog" | "photo" };

const shareOf = (canvas: HTMLCanvasElement, event: MouseEvent) => {
  const box = canvas.getBoundingClientRect();
  return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
};

const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

const zoneOf = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLElement>("[data-cover-designer-drop]") : null;

export const wireDrop = (
  dialog: HTMLElement,
  canvas: HTMLCanvasElement,
  take: (files: File[], where: DropZone) => void,
) => {
  const zones = [...dialog.querySelectorAll<HTMLElement>("[data-cover-designer-drop]")];
  const ring = (lit: HTMLElement | null) => {
    for (const zone of zones) zone.dataset.dropping = String(zone === lit);
  };
  const whereOf = (event: DragEvent) => {
    const zone = zoneOf(event.target)?.dataset.coverDesignerDrop;
    const where: DropZone =
      zone === "preview"
        ? { share: shareOf(canvas, event), zone }
        : { zone: zone === "photo" ? "photo" : "dialog" };
    return where;
  };
  dialog.addEventListener("dragover", (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    ring(zoneOf(event.target));
  });
  dialog.addEventListener("dragleave", (event) => {
    if (!zoneOf(event.relatedTarget)) ring(null);
  });
  dialog.addEventListener("drop", (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    ring(null);
    take([...(event.dataTransfer?.files ?? [])], whereOf(event));
  });
};
