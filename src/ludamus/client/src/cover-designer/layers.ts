import { type CoverImage, drawImageBlock } from "./image";
import type { Palette } from "./palettes";
import { type CoverPhoto, drawPhoto } from "./photo";
import { type CoverText, drawTextBlock } from "./text";

export type Layer = CoverImage | CoverText;

/**
 * Clears the canvas, lays the photo down when the background is one, and draws
 * every layer on it, first to last. Returns where each layer landed, null for
 * an empty text, which draws nothing.
 */
export const drawLayers = (
  ctx: CanvasRenderingContext2D,
  layers: readonly Layer[],
  palette: Palette,
  photo: CoverPhoto | null,
) => {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  if (photo) drawPhoto(ctx, photo);
  return layers.map((layer) =>
    layer.kind === "image"
      ? drawImageBlock(ctx, layer, palette)
      : drawTextBlock(ctx, layer, { onPhoto: photo !== null, palette }),
  );
};

/** What the list calls a layer: an image by its file's name, a text by its words. */
export const layerName = (layer: Layer) =>
  layer.kind === "image" ? layer.name : layer.value.trim();
