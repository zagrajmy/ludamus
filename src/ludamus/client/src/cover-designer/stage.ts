import type { Point } from "./geometry";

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

const canvasPoint = (canvas: HTMLCanvasElement, event: MouseEvent) => {
  const box = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - box.left) * (canvas.width / box.width),
    y: (event.clientY - box.top) * (canvas.height / box.height),
  };
};

export const wireStage = (canvas: HTMLCanvasElement, gestures: StageGestures) => {
  let pressed: { from: Point; pointer: number } | null = null;

  const ignored = (event: PointerEvent) =>
    pressed !== null || event.button !== 0 || gestures.placing();

  canvas.addEventListener("pointerdown", (event) => {
    if (ignored(event)) return;
    const point = canvasPoint(canvas, event);
    if (!gestures.pick(point)) return;
    pressed = { from: point, pointer: event.pointerId };
    canvas.setPointerCapture(event.pointerId);
  });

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

  const release = (event: PointerEvent) => {
    if (event.pointerId === pressed?.pointer) pressed = null;
  };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener("lostpointercapture", release);
};
