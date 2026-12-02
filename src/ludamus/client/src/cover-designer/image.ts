/**
 * A picture on a cover, such as the venue's or the organizers' logo. It is
 * placed like a text block, keeps its own proportions, and can sit on a light
 * plate so a logo drawn for white paper still reads on any pattern.
 */
import { type Box, cornerFor, marginOf } from "./geometry";
import { type Palette } from "./palettes";

export interface CoverImage {
  kind: "image";
  /** The file's name, which names the image in the list. */
  name: string;
  picture: HTMLImageElement;
  plate: boolean;
  /** 1 is a picture a fifth of the cover's height; the slider runs either side of it. */
  size: number;
  /** As a text's: 0 to 1 across the room the margins leave. */
  x: number;
  y: number;
}

/** At size 1: the picture's height, and the plate's padding and corner, as fractions of the cover's height. */
const IMAGE = { height: 0.2, pad: 0.03, radius: 0.025 };

interface Frame extends Box {
  /** Where the picture itself goes, inside the plate's padding. */
  inner: Box;
}

/** The picture's size at `size`, shrunk to fit inside the margins and keeping its proportions. */
const pictureSize = (canvas: HTMLCanvasElement, image: CoverImage, pad: number) => {
  const margin = marginOf(canvas);
  const ratio = image.picture.naturalWidth / Math.max(1, image.picture.naturalHeight) || 1;
  const wanted = canvas.height * IMAGE.height * image.size;
  const fit = Math.min(
    1,
    (canvas.width - 2 * (margin + pad)) / (wanted * ratio),
    (canvas.height - 2 * (margin + pad)) / wanted,
  );
  return { height: wanted * fit, width: wanted * ratio * fit };
};

const frameOf = (canvas: HTMLCanvasElement, image: CoverImage): Frame => {
  const pad = image.plate ? canvas.height * IMAGE.pad : 0;
  const picture = pictureSize(canvas, image, pad);
  const size = { height: picture.height + 2 * pad, width: picture.width + 2 * pad, x: 0, y: 0 };
  const corner = cornerFor(canvas, size, image);
  return {
    ...size,
    ...corner,
    inner: { ...picture, x: corner.x + pad, y: corner.y + pad },
  };
};

/** Where `image` would land, without drawing it. */
export const imageBox = (canvas: HTMLCanvasElement, image: CoverImage): Box => {
  const { height, width, x, y } = frameOf(canvas, image);
  return { height, width, x, y };
};

/** Draws the picture, on its plate when it has one, and returns where it landed. */
export const drawImageBlock = (
  ctx: CanvasRenderingContext2D,
  image: CoverImage,
  palette: Palette,
): Box => {
  const frame = frameOf(ctx.canvas, image);
  if (image.plate) {
    ctx.fillStyle = palette.light;
    ctx.beginPath();
    ctx.roundRect(frame.x, frame.y, frame.width, frame.height, ctx.canvas.height * IMAGE.radius);
    ctx.fill();
  }
  const { inner } = frame;
  ctx.drawImage(image.picture, inner.x, inner.y, inner.width, inner.height);
  return imageBox(ctx.canvas, image);
};

/**
 * Encodes a canvas as a file named `stem`. Safari cannot write WebP and hands
 * back a PNG; the extension follows the type it gave.
 */
export const canvasFile = async (canvas: HTMLCanvasElement, stem: string): Promise<File> => {
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, "image/webp", 0.9);
  });
  if (!blob) throw new Error(`cover designer: the browser made no image of ${stem}`);
  const extension = blob.type === "image/webp" ? "webp" : "png";
  return new File([blob], `${stem}.${extension}`, { type: blob.type });
};

/** Reads an image file into a picture the canvas can draw; rejects a file that is not one. */
export const readPicture = (file: File): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const picture = new Image();
    picture.addEventListener("load", () => {
      URL.revokeObjectURL(url);
      resolve(picture);
    });
    picture.addEventListener("error", () => {
      URL.revokeObjectURL(url);
      reject(new Error(`cover designer: ${file.name} is not a picture the browser can read`));
    });
    picture.src = url;
  });
