import type { Design } from "./design";
import { type SavedDesign, scaledFile, toSaved } from "./saved";

/** A design about to be kept with the event, and the form fields it goes up in. */
interface KeptDesign {
  data: SavedDesign;
  field: HTMLInputElement;
  images: HTMLInputElement;
  pictures: ReturnType<typeof toSaved>["pictures"];
}

const fileList = (files: readonly File[]) => {
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(file);
  return transfer.files;
};

const formInput = (input: HTMLInputElement, name: string | undefined) => {
  const element = name ? input.form?.elements.namedItem(name) : null;
  return element instanceof HTMLInputElement ? element : null;
};

/** The design as the click saw it, where the page keeps designs with the cover. */
export const keptDesign = (input: HTMLInputElement, fields: DOMStringMap, design: Design) => {
  const field = formInput(input, fields.designField);
  const images = formInput(input, fields.designImagesField);
  if (!field || !images) return null;
  return { field, images, ...toSaved(design) };
};

/** The design's pictures as files, scaled down; null when one will not scale. */
export const scaledPictures = async (kept: KeptDesign | null) => {
  if (!kept) return null;
  try {
    return await Promise.all(kept.pictures.map(scaledFile));
  } catch (error) {
    console.warn("cover designer: the design will not be kept", error);
    return null;
  }
};

/** Puts the design and its pictures in the form; without them the cover still goes. */
export const keepDesign = (kept: KeptDesign | null, pictures: File[] | null) => {
  if (!kept) return;
  kept.images.files = fileList(pictures ?? []);
  kept.field.value = pictures ? JSON.stringify(kept.data) : "";
};

/** Empties the design's form fields, so a cover from elsewhere goes up alone. */
export const dropDesign = (input: HTMLInputElement, fields: DOMStringMap) => {
  for (const name of [fields.designField, fields.designImagesField]) {
    const field = formInput(input, name);
    if (field) field.value = "";
  }
};

/** Puts the cover into the file input; dropzone.ts previews it on `change`. */
export const putCover = (input: HTMLInputElement, file: File) => {
  input.files = fileList([file]);
  input.dispatchEvent(new Event("change", { bubbles: true }));
};
