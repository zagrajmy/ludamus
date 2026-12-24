/** A rectangle in a canvas's pixels. */
export interface Box {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface Point {
  x: number;
  y: number;
}

const MARGIN = 0.045;

export const clampUnit = (value: number) => Math.min(1, Math.max(0, value));

export const marginOf = (canvas: HTMLCanvasElement) => canvas.width * MARGIN;

const freeRoom = (room: number, size: number, margin: number) =>
  Math.max(0, room - 2 * margin - size);

/** The top-left corner of a `width` × `height` block placed at `at`. */
export const cornerFor = (canvas: HTMLCanvasElement, size: Box, at: Point) => {
  const margin = marginOf(canvas);
  return {
    x: margin + clampUnit(at.x) * freeRoom(canvas.width, size.width, margin),
    y: margin + clampUnit(at.y) * freeRoom(canvas.height, size.height, margin),
  };
};

/** Where a block would land if its top-left corner went to `corner`, as x and y. */
export const placeFor = (canvas: HTMLCanvasElement, box: Box, corner: Point) => {
  const margin = marginOf(canvas);
  const along = (start: number, room: number, size: number) => {
    const free = freeRoom(room, size, margin);
    return free === 0 ? 0.5 : clampUnit((start - margin) / free);
  };
  return {
    x: along(corner.x, canvas.width, box.width),
    y: along(corner.y, canvas.height, box.height),
  };
};

/** The x and y that centre a block of `box`'s size on a point, as near as the margins allow. */
export const placeCentred = (canvas: HTMLCanvasElement, box: Box, point: Point) =>
  placeFor(canvas, box, { x: point.x - box.width / 2, y: point.y - box.height / 2 });

/** Whether a point falls inside a box. */
export const contains = (box: Box, point: Point) =>
  point.x >= box.x &&
  point.x <= box.x + box.width &&
  point.y >= box.y &&
  point.y <= box.y + box.height;

/** Preview only: a ring around the block being edited, legible on any pattern. */
export const drawSelection = (ctx: CanvasRenderingContext2D, box: Box, pixelRatio: number) => {
  const gap = 4 * pixelRatio;
  ctx.save();
  ctx.lineWidth = 1.5 * pixelRatio;
  ctx.shadowColor = "rgb(0 0 0 / 0.55)";
  ctx.shadowBlur = 2 * pixelRatio;
  ctx.strokeStyle = "rgb(255 255 255 / 0.95)";
  ctx.beginPath();
  ctx.roundRect(
    box.x - gap,
    box.y - gap,
    box.width + 2 * gap,
    box.height + 2 * gap,
    6 * pixelRatio,
  );
  ctx.stroke();
  ctx.restore();
};

/**
 * The band the cover's cards and banners keep, as the dropzone's guide draws
 * it (components/file-dropzone.html): `top` is its upper edge as a share of
 * the height, and the band is centred, so its lower edge is at `1 - top`.
 */
export const drawCropGuide = (ctx: CanvasRenderingContext2D, pixelRatio: number, top: number) => {
  const { height, width } = ctx.canvas;
  ctx.save();
  ctx.setLineDash([5 * pixelRatio, 4 * pixelRatio]);
  ctx.lineWidth = pixelRatio;
  ctx.shadowColor = "rgb(0 0 0 / 0.7)";
  ctx.shadowBlur = 1.5 * pixelRatio;
  ctx.strokeStyle = "rgb(255 255 255 / 0.85)";
  ctx.strokeRect(width * 0.02, height * top, width * 0.96, height * (1 - 2 * top));
  ctx.restore();
};

/** Whether any drawn block reaches past the band, so some card cuts it. */
export const leavesCropBand = (boxes: readonly (Box | null)[], height: number, top: number) =>
  boxes.some(
    (box) => box !== null && (box.y < height * top || box.y + box.height > height * (1 - top)),
  );
