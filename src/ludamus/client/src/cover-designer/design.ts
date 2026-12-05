/**
 * The cover designer's design: what a cover is made of while it is edited,
 * the calm one it opens on, and the settings a new text or image starts with.
 */
import type { Point } from "./geometry";
import type { CoverImage } from "./image";
import type { Layer } from "./layers";
import { customPalette, type Palette, PALETTES, type PatternId, PATTERNS, RAMPS } from "./palettes";
import type { CoverPhoto } from "./photo";
import type { PatternSettings } from "./render";
import type { CoverText } from "./text";

export interface Design {
  amount: number;
  angle: number;
  /** Whether the pattern or the photo fills the cover; the other is kept for switching back. */
  backdrop: "pattern" | "photo";
  custom: { accent: string; ground: string };
  density: number;
  layers: Layer[];
  palette: string;
  pattern: PatternId;
  photo: CoverPhoto | null;
  seed: number;
}

export type Tool = "select" | "text";

/** Texts and images together: more than this and a cover stops reading as a cover. */
const MAX_LAYERS = 6;

export const STARTER: Design = {
  amount: 0.4,
  angle: 0,
  backdrop: "pattern",
  custom: { accent: RAMPS.coral[500], ground: RAMPS.warm[150] },
  density: 4.6,
  layers: [],
  palette: "hall",
  pattern: "dice",
  photo: null,
  seed: 1,
};

export const NEW_TEXT: CoverText = {
  align: "left",
  color: "auto",
  kind: "text",
  plate: true,
  size: 1,
  value: "",
  x: 0,
  y: 0.5,
};

/** A new image's settings: no plate, since many logos come on their own white ground. */
export const NEW_IMAGE = { plate: false, size: 1 };

/** The position grid's nine spots, as a layer's x and y. */
export const ANCHORS: Record<string, Point> = Object.fromEntries(
  (["top", "middle", "bottom"] as const).flatMap((row, y) =>
    (["left", "center", "right"] as const).map((column, x) => [
      `${row}-${column}`,
      { x: x / 2, y: y / 2 },
    ]),
  ),
);

/** Where "Add text" and "Add image" put each new layer in turn, so a run of them doesn't pile up. */
const SPOTS: Point[] = ["middle-left", "top-left", "bottom-left", "top-right", "bottom-right"].map(
  (anchor) => ANCHORS[anchor]!,
);

export const nextSpot = (design: Design): Point => SPOTS[design.layers.length % SPOTS.length]!;

export const isFull = (design: Design): boolean => design.layers.length >= MAX_LAYERS;

export const anchorOf = (layer: Layer | undefined): string =>
  Object.entries(ANCHORS).find(([, at]) => at.x === layer?.x && at.y === layer.y)?.[0] ?? "";

export const textOf = (layer: Layer | undefined): CoverText | undefined =>
  layer?.kind === "text" ? layer : undefined;

export const imageOf = (layer: Layer | undefined): CoverImage | undefined =>
  layer?.kind === "image" ? layer : undefined;

/** The photo when it is the background, else null. */
export const backgroundPhoto = (design: Design): CoverPhoto | null =>
  design.backdrop === "photo" ? design.photo : null;

export const paletteOf = (design: Design): Palette =>
  design.palette === "custom"
    ? customPalette(design.custom.ground, design.custom.accent)
    : (PALETTES[design.palette] ?? PALETTES.hall!);

export const settingsOf = (
  design: Design,
  pattern: PatternId = design.pattern,
): PatternSettings => ({
  amount: design.amount,
  angle: design.angle,
  density: design.density,
  palette: paletteOf(design),
  pattern,
  seed: design.seed,
});

const between = (low: number, high: number): number => low + Math.random() * (high - low);
export const newSeed = (): number => Math.floor(between(1, 10_000));
const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)]!;

export const rerolled = (): Partial<Design> => ({
  amount: Number(between(0.2, 0.6).toFixed(2)),
  angle: Math.random() < 0.6 ? 0 : Math.round(between(-30, 30)),
  backdrop: "pattern",
  density: Number(between(3.2, 6.8).toFixed(1)),
  palette: pick(Object.keys(PALETTES)),
  pattern: pick(PATTERNS).id,
  seed: newSeed(),
});
