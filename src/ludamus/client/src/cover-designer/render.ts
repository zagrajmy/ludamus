/**
 * Draws patterns with WebGPU through TypeGPU, and saves a finished cover as a
 * file. Only the designer dialog draws live; pages show the saved image.
 */
import tgpu, { d } from "typegpu";

import { drawLayers, type Layer } from "./layers";
import { hexToRgb, type Palette, type PatternId, PATTERNS } from "./palettes";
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

/** The saved image: 16:9, the ratio the cover upload asks for. */
const OUTPUT = { height: 900, width: 1600 } as const;

const vec4 = (hex: string) => d.vec4f(...hexToRgb(hex), 1);

export const createRenderer = async (): Promise<Renderer> => {
  const root = await tgpu.init();
  const params = root.createUniform(Params);
  const { fragment, vertex } = buildShader(params);
  const format = navigator.gpu.getPreferredCanvasFormat();
  const pipeline = root.createRenderPipeline({ fragment, targets: { format }, vertex });
  const contexts = new WeakMap<HTMLCanvasElement, GPUCanvasContext>();

  const contextFor = (canvas: HTMLCanvasElement): GPUCanvasContext => {
    const known = contexts.get(canvas);
    if (known) return known;
    const context = root.configureContext({ alphaMode: "opaque", canvas, format });
    contexts.set(canvas, context);
    return context;
  };

  const draw = (canvas: HTMLCanvasElement, settings: PatternSettings): void => {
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
      pad: 0,
      pattern: index,
      res: d.vec2f(canvas.width, canvas.height),
      seed: settings.seed,
      shape: vec4(palette.shape),
      shape2: vec4(palette.shape2),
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

const toBlob = (canvas: HTMLCanvasElement): Promise<Blob | null> =>
  new Promise((resolve) => {
    canvas.toBlob(resolve, "image/webp", 0.9);
  });

const fullSizeCanvas = (): HTMLCanvasElement => {
  const canvas = document.createElement("canvas");
  canvas.width = OUTPUT.width;
  canvas.height = OUTPUT.height;
  return canvas;
};

const context2d = (canvas: HTMLCanvasElement): CanvasRenderingContext2D => {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("the browser gave no 2D canvas");
  return ctx;
};

/** Safari cannot write WebP and hands back a PNG; the name follows the type. */
const fileFrom = (blob: Blob | null): File => {
  if (!blob) throw new Error("the browser returned no image");
  const extension = blob.type === "image/webp" ? "webp" : "png";
  return new File([blob], `cover.${extension}`, { type: blob.type });
};

/** Renders the cover at full size, pattern and every text and image, as an image file. */
export const renderCoverFile = async (
  renderer: Renderer,
  settings: PatternSettings,
  layers: readonly Layer[],
): Promise<File> => {
  const words = layers.flatMap((layer) => (layer.kind === "text" ? [layer.value] : []));
  if (words.some((value) => value.trim() !== ""))
    await document.fonts.load(WORDS_FONT, words.join(" "));
  const pattern = fullSizeCanvas();
  const lettering = fullSizeCanvas();
  const out = fullSizeCanvas();
  const ctx = context2d(out);
  renderer.draw(pattern, settings);
  // NOTE: drawImage reads a WebGPU canvas only in the task that drew it, before
  // the browser presents the frame.
  ctx.drawImage(pattern, 0, 0);
  drawLayers(context2d(lettering), layers, settings.palette);
  ctx.drawImage(lettering, 0, 0);
  return fileFrom(await toBlob(out));
};
