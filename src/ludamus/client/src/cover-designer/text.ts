/**
 * The words on a cover: each text is set in Outfit, placed anywhere inside the
 * margins and aligned inside its own block, on a plate or straight on the
 * pattern. One set of functions draws the preview and the saved image, so what
 * people see is what they get.
 */
import { type Box, cornerFor, marginOf, placeCentred, type Point } from "./geometry";
import { isDark, type Palette } from "./palettes";

export type Align = "center" | "left" | "right";
/** A palette role, or "auto": whichever of ink and light reads on what is behind. */
export type TextColor = "accent" | "auto" | "ink" | "light";

export interface CoverText {
  align: Align;
  color: TextColor;
  kind: "text";
  plate: boolean;
  /** 1 is the size the plate was drawn for; the slider runs either side of it. */
  size: number;
  value: string;
  /**
   * Where the block sits, from 0 to 1 across the room the margins leave:
   * 0 puts it against the left (top) margin, 1 against the right (bottom)
   * one, 0.5 centres it. The block never leaves the margins.
   */
  x: number;
  y: number;
}

const MAX_LINES = 3;
/** How faint an empty text's placeholder is drawn in the preview. */
const GHOST_ALPHA = 0.45;

/**
 * Measures at size 1: the font as a fraction of the cover's width, the
 * padding and corner as fractions of the font, so a bigger text gets a bigger
 * plate.
 */
const PLATE = {
  font: 0.042,
  line: 1.16,
  maxWidth: 0.56,
  padX: 0.52,
  padY: 0.4,
  radius: 0.48,
};

interface Plate extends Box {
  fontSize: number;
  lineHeight: number;
  lines: string[];
  padX: number;
  padY: number;
}

const breakLines = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] => {
  const [first, ...rest] = text.trim().split(/\s+/u);
  const lines = [first ?? ""];
  for (const word of rest) {
    const joined = `${lines.at(-1)} ${word}`;
    if (ctx.measureText(joined).width <= maxWidth) lines[lines.length - 1] = joined;
    else lines.push(word);
  }
  return lines;
};

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Cuts whole characters, so an emoji or an accented letter never loses half of itself. */
const ellipsize = (ctx: CanvasRenderingContext2D, line: string, maxWidth: number): string => {
  const parts = Array.from(graphemes.segment(line.replace(/…$/u, "")), ({ segment }) => segment);
  const kept = (): string => parts.join("").trimEnd();
  while (parts.length > 1 && ctx.measureText(`${kept()}…`).width > maxWidth) parts.pop();
  return `${kept()}…`;
};

/** A word longer than the block, with no space to break at, is cut rather than clipped. */
const fitLine = (ctx: CanvasRenderingContext2D, line: string, maxWidth: number): string =>
  ctx.measureText(line).width <= maxWidth ? line : ellipsize(ctx, line, maxWidth);

const clampLines = (ctx: CanvasRenderingContext2D, lines: string[], maxWidth: number): string[] => {
  const kept = lines.slice(0, MAX_LINES).map((line) => fitLine(ctx, line, maxWidth));
  if (lines.length > MAX_LINES) kept.push(ellipsize(ctx, kept.pop() ?? "", maxWidth));
  return kept;
};

const alignedX = (align: Align, plate: Plate): number =>
  ({
    center: plate.x + plate.width / 2,
    left: plate.x + plate.padX,
    right: plate.x + plate.width - plate.padX,
  })[align];

/** Sets the font on `ctx` and lays out `words` with `text`'s size and place. */
const measurePlate = (ctx: CanvasRenderingContext2D, text: CoverText, words: string): Plate => {
  const { width } = ctx.canvas;
  const fontSize = width * PLATE.font * text.size;
  const lineHeight = fontSize * PLATE.line;
  const padX = fontSize * PLATE.padX;
  const padY = fontSize * PLATE.padY;
  const margin = marginOf(ctx.canvas);
  ctx.font = `700 ${fontSize}px Outfit, system-ui, sans-serif`;
  // Bigger words get a wider block, so they wrap into fewer, longer lines.
  const share = Math.min(0.92, PLATE.maxWidth + 0.3 * (text.size - 1));
  // The share caps at 92% of the width, but only the room between the margins is there to fill.
  const maxWidth = Math.min(width * share, width - 2 * margin) - 2 * padX;
  const lines = clampLines(ctx, breakLines(ctx, words, maxWidth), maxWidth);
  const plateWidth = Math.max(...lines.map((line) => ctx.measureText(line).width)) + 2 * padX;
  const plateHeight = lines.length * lineHeight + 2 * padY - (lineHeight - fontSize) * 0.6;
  const corner = cornerFor(
    ctx.canvas,
    { height: plateHeight, width: plateWidth, x: 0, y: 0 },
    text,
  );
  return {
    fontSize,
    height: plateHeight,
    lineHeight,
    lines,
    padX,
    padY,
    width: plateWidth,
    ...corner,
  };
};

/** Every how many pixels the photo under a text is read for its tone. */
const TONE_STEP = 8;

/** Whether what is already drawn under `box` is dark, from a sparse read of its pixels. */
const drawnIsDark = (ctx: CanvasRenderingContext2D, box: Box): boolean => {
  const x = Math.max(0, Math.floor(box.x));
  const y = Math.max(0, Math.floor(box.y));
  const width = Math.max(1, Math.min(ctx.canvas.width - x, Math.ceil(box.width)));
  const height = Math.max(1, Math.min(ctx.canvas.height - y, Math.ceil(box.height)));
  const { data } = ctx.getImageData(x, y, width, height);
  let light = 0;
  let read = 0;
  for (let at = 0; at < data.length; at += 4 * TONE_STEP) {
    light += 0.299 * data[at]! + 0.587 * data[at + 1]! + 0.114 * data[at + 2]!;
    read += 1;
  }
  return light / Math.max(read, 1) < 128;
};

/** What a text sits on: its colors, and whether a photo lies under it rather than the pattern. */
export interface Ground {
  onPhoto: boolean;
  palette: Palette;
}

/** On a plate, auto picks the opposite of the ground; on the ground itself, its contrast. */
const autoColor = (text: CoverText, palette: Palette, groundIsDark: boolean): string =>
  groundIsDark === text.plate ? palette.ink : palette.light;

const paintPlate = (
  ctx: CanvasRenderingContext2D,
  plate: Plate,
  words: string,
  palette: Palette,
): void => {
  ctx.fillStyle = isDark(words) ? palette.light : palette.ink;
  ctx.beginPath();
  ctx.roundRect(plate.x, plate.y, plate.width, plate.height, plate.fontSize * PLATE.radius);
  ctx.fill();
};

const paintWords = (
  ctx: CanvasRenderingContext2D,
  plate: Plate,
  align: Align,
  color: string,
): void => {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  const x = alignedX(align, plate);
  const top = plate.y + plate.padY + plate.fontSize * 0.86;
  for (const [index, line] of plate.lines.entries()) {
    ctx.fillText(line, x, top + index * plate.lineHeight);
  }
};

const boxOf = ({ height, width, x, y }: Plate): Box => ({ height, width, x, y });

/** The ground under a text: the photo drawn there, or else the palette's ground color. */
const isGroundDark = (ctx: CanvasRenderingContext2D, plate: Plate, ground: Ground): boolean =>
  ground.onPhoto ? drawnIsDark(ctx, boxOf(plate)) : isDark(ground.palette.ground);

const wordColor = (
  ctx: CanvasRenderingContext2D,
  { plate, text }: { plate: Plate; text: CoverText },
  ground: Ground,
): string =>
  text.color === "auto"
    ? autoColor(text, ground.palette, isGroundDark(ctx, plate, ground))
    : ground.palette[text.color];

/** Draws one text block as `words` and returns where it landed. */
const drawBlock = (
  ctx: CanvasRenderingContext2D,
  text: CoverText,
  ground: Ground,
  words: string,
): Box => {
  const plate = measurePlate(ctx, text, words);
  const color = wordColor(ctx, { plate, text }, ground);
  if (text.plate) paintPlate(ctx, plate, color, ground.palette);
  paintWords(ctx, plate, text.align, color);
  return boxOf(plate);
};

/** Whether a text says something; an empty one is left off the cover. */
const hasWords = (text: CoverText): boolean => text.value.trim() !== "";

/** Draws a text that says something and returns where it landed; an empty one draws nothing. */
export const drawTextBlock = (
  ctx: CanvasRenderingContext2D,
  text: CoverText,
  ground: Ground,
): Box | null => (hasWords(text) ? drawBlock(ctx, text, ground, text.value) : null);

/** Preview only: an empty text shows its placeholder, faint, until something is typed. */
export const drawGhost = (
  ctx: CanvasRenderingContext2D,
  text: CoverText,
  ground: Ground,
  placeholder: string,
): Box => {
  ctx.save();
  ctx.globalAlpha = GHOST_ALPHA;
  const box = drawBlock(ctx, text, ground, placeholder);
  ctx.restore();
  return box;
};

/** The x and y that centre `text`, set as `words`, on a point, as near as the margins allow. */
export const placeTextAround = (
  ctx: CanvasRenderingContext2D,
  text: CoverText,
  words: string,
  point: Point,
): Point => placeCentred(ctx.canvas, boxOf(measurePlate(ctx, text, words)), point);
