/**
 * Colours and patterns of the cover designer. The ramps are Tessera's own
 * (index.css); a palette names seven roles every pattern draws with.
 */

export const RAMPS = {
  coral: {
    50: "#fef5f3",
    100: "#ffe5df",
    200: "#ffcfc5",
    300: "#ffab9a",
    400: "#ff7d61",
    500: "#f85a3c",
    600: "#e53e20",
    700: "#c13118",
    800: "#9f2c18",
    900: "#842a1b",
    950: "#4a1610",
  },
  teal: {
    50: "#f0fdfa",
    100: "#ccfbef",
    200: "#9af5df",
    300: "#5fe9cb",
    400: "#2dd4b3",
    500: "#14b89b",
    600: "#0d947e",
    700: "#0f7666",
    800: "#115e53",
    900: "#134e45",
  },
  warm: {
    50: "#fdfcfb",
    100: "#f7f5f3",
    150: "#f3f0ed",
    200: "#f0ece8",
    300: "#e4ddd6",
    400: "#c9bfb3",
    500: "#a69a8c",
    600: "#7d7164",
    700: "#5c534a",
    800: "#3d3732",
    900: "#252220",
  },
} as const;

/**
 * ground: the floor; motif: main objects; motifQuiet: quiet objects; ink: fine
 * detail; accent: taken seats, tokens, the route; accent2: one rare highlight;
 * light: card faces and text plates on dark grounds.
 */
export interface Palette {
  accent: string;
  accent2: string;
  ground: string;
  ink: string;
  light: string;
  motif: string;
  motifQuiet: string;
}

const { coral, teal, warm } = RAMPS;

export const PALETTES = new Map<string, Palette>(
  Object.entries({
    coral: {
      accent: warm[50],
      accent2: teal[700],
      ground: coral[500],
      ink: coral[950],
      light: coral[50],
      motif: coral[700],
      motifQuiet: coral[400],
    },
    hall: {
      accent: coral[500],
      accent2: teal[500],
      ground: warm[150],
      ink: warm[800],
      light: warm[50],
      motif: warm[400],
      motifQuiet: warm[300],
    },
    mint: {
      accent: coral[500],
      accent2: teal[600],
      ground: teal[50],
      ink: teal[900],
      light: "#ffffff",
      motif: teal[200],
      motifQuiet: teal[100],
    },
    night: {
      accent: coral[500],
      accent2: teal[400],
      ground: warm[900],
      ink: "#141210",
      light: warm[100],
      motif: warm[700],
      motifQuiet: warm[800],
    },
    paper: {
      accent: warm[900],
      accent2: coral[500],
      ground: warm[50],
      ink: warm[900],
      light: "#ffffff",
      motif: warm[300],
      motifQuiet: warm[200],
    },
    peach: {
      accent: teal[700],
      accent2: coral[600],
      ground: coral[100],
      ink: coral[900],
      light: coral[50],
      motif: coral[300],
      motifQuiet: coral[200],
    },
    sea: {
      accent: coral[400],
      accent2: teal[200],
      ground: teal[700],
      ink: "#0a2b26",
      light: teal[50],
      motif: teal[900],
      motifQuiet: teal[600],
    },
  }),
);

export const isPaletteRole = (palette: Palette, role: string | undefined): role is keyof Palette =>
  role !== undefined && Object.hasOwn(palette, role);

/**
 * In the shader's order: the index is the pattern number it switches on.
 * `scale`: how many cells one unit of the Size slider means for this pattern.
 */
export const PATTERNS = [
  { id: "dice", scale: 0.82 },
  { id: "hexes", scale: 1.25 },
  { id: "trail", scale: 0.9 },
  { id: "paths", scale: 0.85 },
  { id: "cards", scale: 0.78 },
] as const;

export type PatternId = (typeof PATTERNS)[number]["id"];

export const isPatternId = (id: string | undefined): id is PatternId =>
  PATTERNS.some((pattern) => pattern.id === id);

type Vec3 = [number, number, number];

const vec3 = (x: number, y: number, z: number) => {
  const vector: Vec3 = [x, y, z];
  return vector;
};

export const hexToRgb = (hex: string) =>
  vec3(
    Number.parseInt(hex.slice(1, 3), 16) / 255,
    Number.parseInt(hex.slice(3, 5), 16) / 255,
    Number.parseInt(hex.slice(5, 7), 16) / 255,
  );

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const clamp01 = (c: number) => Math.min(1, Math.max(0, c));

const rgbToOklab = ([red, green, blue]: Vec3) => {
  const [r, g, b] = [toLinear(red), toLinear(green), toLinear(blue)];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return vec3(
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  );
};

const oklabToRgb = ([lightness, a, b]: Vec3) => {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return vec3(
    clamp01(toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)),
    clamp01(toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)),
    clamp01(toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)),
  );
};

const rgbToHex = (rgb: Vec3) =>
  `#${rgb
    .map((c) =>
      Math.round(c * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

const mixHex = (from: string, to: string, t: number) => {
  const a = rgbToOklab(hexToRgb(from));
  const b = rgbToOklab(hexToRgb(to));
  const between = (start: number, end: number) => start + (end - start) * t;
  return rgbToHex(oklabToRgb([between(a[0], b[0]), between(a[1], b[1]), between(a[2], b[2])]));
};

/** Whether a color reads as dark, by its OKLab lightness. */
export const isDark = (hex: string) => rgbToOklab(hexToRgb(hex))[0] < 0.6;

const GROUND_TONES = {
  dark: { ink: "#000000", inkMix: 0.55, light: warm[100], motifMix: 0.22, toward: "#ffffff" },
  light: { ink: "#1b1917", inkMix: 0.85, light: "#ffffff", motifMix: 0.24, toward: "#1b1917" },
} as const;

const TEAL_STEPS: readonly string[] = Object.values(teal);

/** A whole palette from the two colors a person picks: the rest lean toward ink. */
export const customPalette = (ground: string, accent: string) => {
  const tone = GROUND_TONES[isDark(ground) ? "dark" : "light"];
  return {
    accent,
    accent2: TEAL_STEPS.includes(accent) ? coral[500] : teal[500],
    ground,
    ink: mixHex(ground, tone.ink, tone.inkMix),
    light: tone.light,
    motif: mixHex(ground, tone.toward, tone.motifMix),
    motifQuiet: mixHex(ground, tone.toward, 0.1),
  };
};
