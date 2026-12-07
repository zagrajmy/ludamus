import { Data, Result } from "effect";
import { Base64 } from "effect/encoding";

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export const IMAGE_TOO_LARGE = "Image too large. Maximum size is 8 MB.";

export const UNSUPPORTED_IMAGE =
  "Unsupported image format. Use JPG, PNG, WebP, or AVIF.";

export const UNSUPPORTED_LOGO =
  "Unsupported image format. Use JPG, PNG, WebP, AVIF, or SVG.";

export const UNSAFE_SVG = "Invalid or unsafe SVG file.";

export type ImageKind = "avif" | "jpeg" | "png" | "svg" | "webp";

export const IMAGE_SUFFIXES: Readonly<Record<ImageKind, string>> = {
  avif: ".avif",
  jpeg: ".jpg",
  png: ".png",
  svg: ".svg",
  webp: ".webp",
};

const startsWith = (bytes: Uint8Array, prefix: readonly number[], offset = 0) =>
  prefix.every((byte, index) => bytes[offset + index] === byte);

const ascii = (text: string): readonly number[] => [
  ...new TextEncoder().encode(text),
];

export const imageKindOf = (bytes: Uint8Array): ImageKind | null => {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return "png";
  }

  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return "jpeg";
  }

  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) {
    return "webp";
  }

  return startsWith(bytes, ascii("ftypavif"), 4) ? "avif" : null;
};

export type ImageCheck = Data.TaggedEnum<{
  Accepted: { readonly bytes: Uint8Array; readonly kind: ImageKind };
  Refused: { readonly msgid: string };
}>;

export const ImageCheck = Data.taggedEnum<ImageCheck>();

const decodedBytes = (dataUrl: string) => {
  const comma = dataUrl.indexOf(",");
  const header = comma === -1 ? "" : dataUrl.slice(0, comma);

  if (!header.startsWith("data:") || !header.endsWith(";base64")) {
    return null;
  }

  const decoded = Base64.decode(dataUrl.slice(comma + 1));

  return Result.isFailure(decoded) ? null : decoded.success;
};

const looksLikeSvg = (bytes: Uint8Array) =>
  new TextDecoder()
    .decode(bytes.slice(0, 64))
    .replace(/^[\uFEFF \t\r\n]+/u, "")
    .startsWith("<");

const FORBIDDEN_SVG = [
  /<\s*(?:[\w-]+:)?script\b/iu,
  /<\s*(?:[\w-]+:)?foreignobject\b/iu,
  /\s(?:[\w-]+:)?on[\w-]*\s*=/iu,
  /<!ENTITY/iu,
];

const ROOT_SVG =
  /^(?:\s|<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*<\s*(?:[\w-]+:)?svg\b/iu;

export const isSafeSvg = (text: string) =>
  ROOT_SVG.test(text.replace(/^\uFEFF/u, "")) &&
  /<\/\s*(?:[\w-]+:)?svg\s*>\s*$/iu.test(text) &&
  !FORBIDDEN_SVG.some((pattern) => pattern.test(text)) &&
  !/javascript:/iu.test(text.replaceAll(/\s+/gu, ""));

export const checkLogoDataUrl = (dataUrl: string): ImageCheck => {
  const bytes = decodedBytes(dataUrl);

  if (bytes === null) {
    return ImageCheck.Refused({ msgid: UNSUPPORTED_LOGO });
  }

  if (bytes.length > MAX_IMAGE_BYTES) {
    return ImageCheck.Refused({ msgid: IMAGE_TOO_LARGE });
  }

  if (looksLikeSvg(bytes)) {
    return isSafeSvg(new TextDecoder().decode(bytes))
      ? ImageCheck.Accepted({ bytes, kind: "svg" })
      : ImageCheck.Refused({ msgid: UNSAFE_SVG });
  }

  const kind = imageKindOf(bytes);

  return kind === null
    ? ImageCheck.Refused({ msgid: UNSUPPORTED_LOGO })
    : ImageCheck.Accepted({ bytes, kind });
};

export const checkImageDataUrl = (dataUrl: string): ImageCheck => {
  const comma = dataUrl.indexOf(",");
  const header = comma === -1 ? "" : dataUrl.slice(0, comma);

  if (!header.startsWith("data:") || !header.endsWith(";base64")) {
    return ImageCheck.Refused({ msgid: UNSUPPORTED_IMAGE });
  }

  const decoded = Base64.decode(dataUrl.slice(comma + 1));

  if (Result.isFailure(decoded)) {
    return ImageCheck.Refused({ msgid: UNSUPPORTED_IMAGE });
  }

  const bytes = decoded.success;

  if (bytes.length > MAX_IMAGE_BYTES) {
    return ImageCheck.Refused({ msgid: IMAGE_TOO_LARGE });
  }

  const kind = imageKindOf(bytes);

  return kind === null
    ? ImageCheck.Refused({ msgid: UNSUPPORTED_IMAGE })
    : ImageCheck.Accepted({ bytes, kind });
};
