import { bindDrag, dragThreshold } from "@ui-sdk/core";
import { createVelocityTracker, rubberBand, solveSpring } from "@ui-sdk/core/gesture";
import { type PointerEvent, type RefObject, useEffect, useRef } from "react";

import { FLOATING } from "./use-floating-window";

// Past this share of the window's height, a release closes it.
const CLOSE_AT = 0.25;
// A flick faster than this, in px/ms downwards, closes it from anywhere.
const FLICK = 0.4;
// How far a push upwards stretches before it stops giving.
const STRETCH = 40;
const SPRING_RESPONSE = 0.3;
const SETTLED_PX = 0.5;
const SETTLED_SPEED = 0.02;

const reducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

// On a phone the chat fills the screen, so a view marked `data-parley-swipe`
// lets it go away the way a sheet does: the window follows a finger pulling
// down, then closes past a quarter of its height or on a flick, and springs
// back otherwise. A `data-parley-swipe-scroll` list scrolled away from its top
// scrolls instead. The window moves by `translate`, which its opening
// transition leaves alone.
export function useSwipeToClose(frameRef: RefObject<HTMLElement | null>, close: () => void) {
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  return (event: PointerEvent<HTMLElement>) => {
    const frame = frameRef.current;
    const target = event.target as Element;
    const scroller = target.closest<HTMLElement>("[data-parley-swipe-scroll]");
    if (
      frame === null ||
      target.closest("[data-parley-swipe]") === null ||
      !event.isPrimary ||
      event.button !== 0 ||
      matchMedia(FLOATING).matches ||
      (scroller !== null && scroller.scrollTop > 0)
    )
      return;
    stop.current?.();
    const place = (px: number) => {
      frame.style.translate = px === 0 ? "" : `0 ${px}px`;
    };
    const tracker = createVelocityTracker();
    const startX = event.clientX;
    const startY = event.clientY;
    let offset = 0;
    let frameId = 0;
    const settle = (to: number, speed: number, done?: () => void) => {
      if (reducedMotion()) {
        place(to);
        done?.();
        return;
      }
      const spring = solveSpring(SPRING_RESPONSE, 1, offset - to, speed);
      const start = performance.now();
      const tick = () => {
        const t = performance.now() - start;
        if (
          Math.abs(spring.position(t)) < SETTLED_PX &&
          Math.abs(spring.velocity(t)) < SETTLED_SPEED
        ) {
          place(to);
          done?.();
          return;
        }
        place(to + spring.position(t));
        frameId = requestAnimationFrame(tick);
      };
      frameId = requestAnimationFrame(tick);
    };
    const unbind = bindDrag(frame, event.nativeEvent, {
      cancelOnEscape: true,
      onEnd: (end, canceled) => {
        const speed = canceled ? 0 : tracker.velocity(end.timeStamp);
        const height = frame.offsetHeight;
        if (!canceled && (offset > height * CLOSE_AT || speed > FLICK)) {
          settle(height, Math.max(speed, 0), () => {
            close();
            place(0);
          });
        } else {
          settle(0, speed);
        }
      },
      onMove: ({ event: moved, y }) => {
        tracker.add(moved.timeStamp, y);
        const pulled = y - startY;
        offset = pulled >= 0 ? pulled : -rubberBand(-pulled, STRETCH);
        place(offset);
      },
      // Only a pull that starts downwards; sideways or up stays the page's.
      onStart: (moved) => moved.clientY - startY > Math.abs(moved.clientX - startX),
      threshold: dragThreshold,
    });
    stop.current = () => {
      unbind();
      cancelAnimationFrame(frameId);
      place(0);
    };
  };
}
