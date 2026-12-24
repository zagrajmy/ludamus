import tgpu, { d } from "typegpu";

import { canvasFile } from "./image";
import { drawLayers, type Layer } from "./layers";
import { hexToRgb, type Palette, type PatternId, PATTERNS } from "./palettes";
import type { CoverPhoto } from "./photo";
import { buildShader, Params } from "./shader";

export interface PatternSettings {
  amount: number;
  angle: number;
  density: number;
  palette: Palette;
  pattern: PatternId;
  seed: number;
}

export interface Renderer {
  /** False once the GPU device is lost; a lost renderer draws nothing and is replaced. */
  alive: () => boolean;
  draw: (canvas: HTMLCanvasElement, settings: PatternSettings) => void;
  lost: Promise<GPUDeviceLostInfo>;
}

/** The face the words are set in; loading it for the actual text pulls in every subset it needs. */
export const WORDS_FONT = "700 40px Outfit";

const OUTPUT = { height: 900, width: 1600 } as const;

const vec4 = (hex: string) => d.vec4f(...hexToRgb(hex), 1);

const createRenderer = async () => {
  const root = await tgpu.init();
  const params = root.createUniform(Params);
  const { fragment, vertex } = buildShader(params);
  const format = navigator.gpu.getPreferredCanvasFormat();
  const pipeline = root.createRenderPipeline({ fragment, targets: { format }, vertex });
  const contexts = new WeakMap<HTMLCanvasElement, GPUCanvasContext>();

  const contextFor = (canvas: HTMLCanvasElement) => {
    const known = contexts.get(canvas);
    if (known) return known;
    const context = root.configureContext({ alphaMode: "opaque", canvas, format });
    contexts.set(canvas, context);
    return context;
  };

  const draw = (canvas: HTMLCanvasElement, settings: PatternSettings) => {
    const index = PATTERNS.findIndex((p) => p.id === settings.pattern);
    const { palette } = settings;
    params.write({
      accent: vec4(palette.accent),
      accent2: vec4(palette.accent2),
      amount: settings.amount,
      angle: (settings.angle * Math.PI) / 180,
      density: settings.density * (PATTERNS[index]?.scale ?? 1),
      ground: vec4(palette.ground),
      ink: vec4(palette.ink),
      light: vec4(palette.light),
      motif: vec4(palette.motif),
      motifQuiet: vec4(palette.motifQuiet),
      pad: 0,
      pattern: index,
      res: d.vec2f(canvas.width, canvas.height),
      seed: settings.seed,
    });
    pipeline
      .withColorAttachment({
        clearValue: [0, 0, 0, 1],
        loadOp: "clear",
        storeOp: "store",
        view: contextFor(canvas),
      })
      .draw(3);
  };

  let alive = true;
  void root.device.lost.then(() => {
    alive = false;
  });
  return { alive: () => alive, draw, lost: root.device.lost };
};

let shared: Promise<Renderer> | null = null;

/**
 * One renderer for every designer on the page. Decided synchronously, so
 * calls that arrive together share one attempt. An attempt that fails, or
 * whose device is lost later, is forgotten and the next call starts afresh.
 */
export const sharedRenderer = () => {
  if (shared) return shared;
  const attempt = createRenderer();
  shared = attempt;
  const forget = () => {
    if (shared === attempt) shared = null;
  };
  void attempt.then((renderer) => renderer.lost).then(forget, forget);
  return attempt;
};

const fullSizeCanvas = () => {
  const canvas = document.createElement("canvas");
  canvas.width = OUTPUT.width;
  canvas.height = OUTPUT.height;
  return canvas;
};

const context2d = (canvas: HTMLCanvasElement) => {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("the browser gave no 2D canvas");
  return ctx;
};

/** What a saved cover is made of; the renderer is only needed when the background is a pattern. */
export interface CoverParts {
  layers: readonly Layer[];
  photo: CoverPhoto | null;
  renderer: Renderer | null;
  settings: PatternSettings;
}

const drawBackground = (ctx: CanvasRenderingContext2D, parts: CoverParts) => {
  if (parts.photo) return;
  if (!parts.renderer) throw new Error("cover designer: a pattern needs a WebGPU renderer");
  const pattern = fullSizeCanvas();
  parts.renderer.draw(pattern, parts.settings);
  ctx.drawImage(pattern, 0, 0);
};

/** Renders the cover at full size, background and every text and image, as an image file. */
export const renderCoverFile = async (parts: CoverParts) => {
  const words = parts.layers.flatMap((layer) => (layer.kind === "text" ? [layer.value] : []));
  if (words.some((value) => value.trim() !== ""))
    await document.fonts.load(WORDS_FONT, words.join(" "));
  const lettering = fullSizeCanvas();
  const out = fullSizeCanvas();
  const ctx = context2d(out);
  drawBackground(ctx, parts);
  drawLayers(context2d(lettering), parts.layers, parts.settings.palette, parts.photo);
  ctx.drawImage(lettering, 0, 0);
  return canvasFile(out, "cover");
};
