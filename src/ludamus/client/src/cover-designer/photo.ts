import { clampUnit, type Point } from "./geometry";

export interface CoverPhoto {
  /** The file's name, shown beside "Replace image". */
  name: string;
  picture: HTMLImageElement;
  x: number;
  y: number;
}

const fitOf = (canvas: HTMLCanvasElement, picture: HTMLImageElement) => {
  const scale = Math.max(
    canvas.width / Math.max(1, picture.naturalWidth),
    canvas.height / Math.max(1, picture.naturalHeight),
  );
  const width = picture.naturalWidth * scale;
  const height = picture.naturalHeight * scale;
  return { height, overflow: { x: width - canvas.width, y: height - canvas.height }, width };
};

/** Fills `ctx`'s canvas with the photo, showing the part its focal point picks. */
export const drawPhoto = (ctx: CanvasRenderingContext2D, photo: CoverPhoto) => {
  const fit = fitOf(ctx.canvas, photo.picture);
  ctx.drawImage(
    photo.picture,
    -fit.overflow.x * photo.x,
    -fit.overflow.y * photo.y,
    fit.width,
    fit.height,
  );
};

const along = (start: number, delta: number, room: number) =>
  room > 0 ? clampUnit(start - delta / room) : start;

/** The focal point after the photo is dragged by `moved` pixels from `from`. */
export const focusAfterDrag = (
  canvas: HTMLCanvasElement,
  photo: CoverPhoto,
  from: Point,
  moved: Point,
) => {
  const { overflow } = fitOf(canvas, photo.picture);
  return { x: along(from.x, moved.x, overflow.x), y: along(from.y, moved.y, overflow.y) };
};
