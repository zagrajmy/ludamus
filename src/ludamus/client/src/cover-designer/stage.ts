/**
 * Pointer gestures on the cover preview. With the Text tool on, a click places
 * a new text; otherwise a press picks the text or image under it (or none) and
 * a drag moves it. Points are in the canvas's own pixels.
 */
import { type Point } from "./geometry";

export interface StageGestures {
  /** Moves the picked layer by how far the pointer has gone since the press. */
  drag: (moved: Point) => void;
  /** Whether a text or image lies under the point, for the hover cursor. */
  over: (point: Point) => boolean;
  /** Selects the topmost layer under the point; returns whether there was one. */
  pick: (point: Point) => boolean;
  place: (point: Point) => void;
  /** Whether the Text tool is on, so the next press places a text. */
  placing: () => boolean;
}

/** Where a pointer event lands on `canvas`, in the canvas's own pixels. */
const canvasPoint = (canvas: HTMLCanvasElement, event: MouseEvent): Point => {
  const box = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - box.left) * (canvas.width / box.width),
    y: (event.clientY - box.top) * (canvas.height / box.height),
  };
};

export const wireStage = (canvas: HTMLCanvasElement, gestures: StageGestures): void => {
  /** Where the drag began, and the one pointer that drives it; a second finger is ignored. */
  let pressed: { from: Point; pointer: number } | null = null;

  /** A press starts no drag while one runs, off the main button, or with the Text tool on. */
  const ignored = (event: PointerEvent): boolean =>
    pressed !== null || event.button !== 0 || gestures.placing();

  canvas.addEventListener("pointerdown", (event) => {
    if (ignored(event)) return;
    const point = canvasPoint(canvas, event);
    if (!gestures.pick(point)) return;
    pressed = { from: point, pointer: event.pointerId };
    canvas.setPointerCapture(event.pointerId);
  });

  // Placing waits for the click: the press would move focus after a pointerdown
  // handler, away from the text field the new text opens.
  canvas.addEventListener("click", (event) => {
    if (gestures.placing()) gestures.place(canvasPoint(canvas, event));
  });

  canvas.addEventListener("pointermove", (event) => {
    const point = canvasPoint(canvas, event);
    if (!pressed) canvas.dataset.hover = String(gestures.over(point));
    else if (event.pointerId === pressed.pointer) {
      gestures.drag({ x: point.x - pressed.from.x, y: point.y - pressed.from.y });
    }
  });

  const release = (event: PointerEvent): void => {
    if (event.pointerId === pressed?.pointer) pressed = null;
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener("lostpointercapture", release);
};
