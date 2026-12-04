/**
 * Draws the designer's live preview: the pattern on the stage and the tiles
 * (WebGPU), and the texts, images and photo on the lettering canvas above it
 * (2D, so they stay live without a GPU).
 */
import { backgroundPhoto, type Design, paletteOf, settingsOf, textOf } from "./design";
import { type Box, drawCropGuide, drawSelection, leavesCropBand } from "./geometry";
import { drawLayers } from "./layers";
import type { PatternId } from "./palettes";
import type { Parts } from "./parts";
import { drawPhoto } from "./photo";
import type { Renderer } from "./render";
import { drawGhost } from "./text";

/** Sizes a canvas to its box in device pixels, and returns the pixel ratio. */
const fitCanvas = (canvas: HTMLCanvasElement): number => {
  const ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
  const box = canvas.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(box.width * ratio));
  canvas.height = Math.max(1, Math.round(box.height * ratio));
  return ratio;
};

export const drawPatterns = (parts: Parts, renderer: Renderer, design: Design): void => {
  fitCanvas(parts.stage);
  renderer.draw(parts.stage, settingsOf(design));
  for (const thumb of parts.dialog.querySelectorAll<HTMLCanvasElement>(
    "[data-cover-designer-thumb]",
  )) {
    fitCanvas(thumb);
    renderer.draw(thumb, settingsOf(design, thumb.dataset.coverDesignerThumb as PatternId));
  }
};

/** Shows the photo on the "Your image" tile once there is one. */
export const drawPhotoThumb = (parts: Parts, design: Design): void => {
  const { photo } = design;
  const thumb = parts.photoThumb;
  thumb.hidden = !photo;
  const ctx = photo && thumb.getContext("2d");
  if (!ctx) return;
  fitCanvas(thumb);
  drawPhoto(ctx, { ...photo, x: 0.5, y: 0.5 });
};

/** The layer being edited, and the words an empty text shows so it can be found. */
interface Editing {
  placeholder: string;
  selected: number;
}

/** Where the layer being edited sits; an empty text draws its placeholder to have one. */
const editedBox = (
  ctx: CanvasRenderingContext2D,
  design: Design,
  boxes: readonly (Box | null)[],
  { placeholder, selected }: Editing,
): Box | null => {
  const text = textOf(design.layers[selected]);
  const ground = { onPhoto: backgroundPhoto(design) !== null, palette: paletteOf(design) };
  return boxes[selected] ?? (text ? drawGhost(ctx, text, ground, placeholder) : null);
};

/** Draws the texts and images, rings the one being edited, and returns where each landed. */
export const drawLettering = (parts: Parts, design: Design, editing: Editing): (Box | null)[] => {
  const canvas = parts.lettering;
  const ratio = fitCanvas(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  const boxes = drawLayers(ctx, design.layers, paletteOf(design), backgroundPhoto(design));
  const edited = editedBox(ctx, design, boxes, editing);
  if (edited) {
    boxes[editing.selected] = edited;
    drawSelection(ctx, edited, ratio);
  }
  parts.cropNote.hidden = !leavesCropBand(boxes, canvas.height, parts.guideTop);
  if (parts.guide.checked) drawCropGuide(ctx, ratio, parts.guideTop);
  return boxes;
};
