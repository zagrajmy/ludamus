/**
 * A cover design as it is kept with its event (pacts/cover_designs.py), and
 * back. Pictures do not travel inside it: the design names them by position,
 * and they go up beside it as files, scaled down, then come back by address.
 */
import type { Design } from "./designer";
import type { CoverImage } from "./image";
import type { Layer } from "./layers";
import type { CoverPhoto } from "./photo";
import type { CoverText } from "./text";

interface SavedImage extends Omit<CoverImage, "picture"> {
  asset: number;
}

interface SavedPhoto extends Omit<CoverPhoto, "picture"> {
  asset: number;
}

export interface SavedDesign {
  backdrop: Design["backdrop"];
  layers: (CoverText | SavedImage)[];
  pattern: Pick<Design, "amount" | "angle" | "custom" | "density" | "palette" | "pattern" | "seed">;
  photo: SavedPhoto | null;
  version: 1;
}

/** A picture the design names, with the name its file goes up under. */
interface NamedPicture {
  name: string;
  picture: HTMLImageElement;
}

/** The longest side a kept picture is scaled down to: the cover's own width. */
const KEPT_SIDE = 1600;

/** The design to keep, and the pictures it names, in the order it names them. */
export const toSaved = (design: Design): { data: SavedDesign; pictures: NamedPicture[] } => {
  const pictures: NamedPicture[] = [];
  const keep = (name: string, picture: HTMLImageElement): number =>
    pictures.push({ name, picture }) - 1;
  const { amount, angle, custom, density, palette, pattern, photo, seed } = design;
  const layers = design.layers.map((layer): CoverText | SavedImage => {
    if (layer.kind === "text") return { ...layer };
    const { picture, ...rest } = layer;
    return { ...rest, asset: keep(layer.name, picture) };
  });
  return {
    data: {
      backdrop: design.backdrop,
      layers,
      pattern: { amount, angle, custom, density, palette, pattern, seed },
      photo: photo && {
        asset: keep(photo.name, photo.picture),
        name: photo.name,
        x: photo.x,
        y: photo.y,
      },
      version: 1,
    },
    pictures,
  };
};

const blobOf = (canvas: HTMLCanvasElement): Promise<Blob | null> =>
  new Promise((resolve) => {
    canvas.toBlob(resolve, "image/webp", 0.9);
  });

/** A picture as a file no wider or taller than the cover; Safari writes PNG, not WebP. */
export const scaledFile = async ({ name, picture }: NamedPicture): Promise<File> => {
  const scale = Math.min(1, KEPT_SIDE / Math.max(picture.naturalWidth, picture.naturalHeight, 1));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(picture.naturalHeight * scale));
  canvas.getContext("2d")?.drawImage(picture, 0, 0, canvas.width, canvas.height);
  const blob = await blobOf(canvas);
  if (!blob) throw new Error(`cover designer: ${name} could not be scaled`);
  const stem = name.replace(/\.[^.]*$/u, "") || "image";
  return new File([blob], `${stem}.${blob.type === "image/webp" ? "webp" : "png"}`, {
    type: blob.type,
  });
};

/** Reads a picture from this origin; null when it will not load. */
export const loadPicture = async (url: string): Promise<HTMLImageElement | null> => {
  const picture = new Image();
  picture.src = url;
  try {
    await picture.decode();
    return picture;
  } catch (error) {
    console.warn("cover designer: a saved picture did not load", url, error);
    return null;
  }
};

const imageBack = (
  layer: SavedImage,
  picture: HTMLImageElement | null | undefined,
): CoverImage[] => {
  if (!picture) return [];
  const { asset: _asset, ...rest } = layer;
  return [{ ...rest, picture }];
};

const photoBack = (
  photo: SavedPhoto | null,
  pictures: readonly (HTMLImageElement | null)[],
): CoverPhoto | null => {
  const picture = photo ? pictures[photo.asset] : null;
  return photo && picture ? { name: photo.name, picture, x: photo.x, y: photo.y } : null;
};

/** The design back, with its pictures; one that did not load is left out. */
export const fromSaved = (
  data: SavedDesign,
  pictures: readonly (HTMLImageElement | null)[],
): Partial<Design> => {
  const photo = photoBack(data.photo, pictures);
  return {
    ...data.pattern,
    backdrop: photo ? data.backdrop : "pattern",
    layers: data.layers.flatMap((layer): Layer[] =>
      layer.kind === "text" ? [{ ...layer }] : imageBack(layer, pictures[layer.asset]),
    ),
    photo,
  };
};
