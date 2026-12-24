import { type CSSProperties, type PointerEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { attempt } from "../attempt";

export const FLOATING = "(min-width: 40rem) and (min-height: 30rem)";
const SPOT_KEY = "parley.window";
const SLOP = 4;

type Spot = { x: number; y: number };
type PlacedStyle = CSSProperties & Record<"--parley-x" | "--parley-y", string>;

function savedSpot() {
  try {
    const [x = Number.NaN, y = Number.NaN] = (localStorage.getItem(SPOT_KEY) ?? "")
      .split(",")
      .map(Number);
    return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
  } catch {
    return null;
  }
}

function saveSpot({ x, y }: Spot) {
  attempt(() => localStorage.setItem(SPOT_KEY, `${x},${y}`));
}

const onDragHandle = (target: EventTarget) =>
  target instanceof Element &&
  target.closest("[data-parley-drag]") !== null &&
  target.closest("a, button, input, label, select, textarea, [role=button]") === null;

export function useFloatingWindow() {
  const frame = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState(savedSpot);

  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    if (!onDragHandle(event.target) || !matchMedia(FLOATING).matches) return;
    const held = frame.current!;
    const box = held.getBoundingClientRect();
    const grip = { x: event.clientX - box.left, y: event.clientY - box.top };
    let last: Spot | null = null;
    const move = (moved: globalThis.PointerEvent) => {
      const spot = { x: moved.clientX - grip.x, y: moved.clientY - grip.y };
      if (last === null && Math.hypot(spot.x - box.left, spot.y - box.top) < SLOP) return;
      last = spot;
      setSpot(spot);
    };
    const stop = () => {
      held.removeEventListener("pointermove", move);
      const moved = last;
      if (moved === null || frame.current === null) return;
      flushSync(() => setSpot(moved));
      const { left, top } = frame.current.getBoundingClientRect();
      setSpot({ x: left, y: top });
      saveSpot({ x: left, y: top });
    };
    held.setPointerCapture(event.pointerId);
    held.addEventListener("pointermove", move);
    held.addEventListener("lostpointercapture", stop, { once: true });
  };

  const placed: PlacedStyle | undefined =
    spot === null
      ? undefined
      : {
          "--parley-x": `clamp(1rem, ${spot.x}px, 100% - var(--parley-width) - 1rem)`,
          "--parley-y": `clamp(1rem, ${spot.y}px, 100% - var(--parley-height) - 1rem)`,
        };
  return { drag, frame, placed };
}
