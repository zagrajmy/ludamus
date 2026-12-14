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

const nothing = (): void => undefined;

// Moves the window by `translate`, which its opening transition leaves alone.
const placer = (frame: HTMLElement) => (px: number) => {
  frame.style.translate = px === 0 ? "" : `0 ${px}px`;
};

// A list scrolled away from its top keeps the pull for itself.
function scrolledDown(target: Element): boolean {
  const scroller = target.closest<HTMLElement>("[data-parley-swipe-scroll]");
  return scroller !== null && scroller.scrollTop > 0;
}

// A press that may become a pull: the main button, inside a view that offers
// it, on a phone, and not on a list that still has room to scroll up.
function pullable(event: PointerEvent<HTMLElement>): boolean {
  const target = event.target as Element;
  return mainPress(event) && target.closest("[data-parley-swipe]") !== null && onPhone(target);
}

const mainPress = (event: PointerEvent<HTMLElement>) => event.isPrimary && event.button === 0;

const onPhone = (target: Element) => !matchMedia(FLOATING).matches && !scrolledDown(target);

type Glide = {
  done: () => void;
  from: number;
  place: (px: number) => void;
  speed: number;
  to: number;
};

// Springs from `from` to `to`, carrying on at `speed` px/ms, then calls
// `done`. Returns what stops it early.
function glide({ done, from, place, speed, to }: Glide): () => void {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    place(to);
    done();
    return nothing;
  }
  const spring = solveSpring(SPRING_RESPONSE, 1, from - to, speed);
  const start = performance.now();
  let frameId = 0;
  const tick = () => {
    const t = performance.now() - start;
    const settled =
      Math.abs(spring.position(t)) < SETTLED_PX && Math.abs(spring.velocity(t)) < SETTLED_SPEED;
    place(settled ? to : to + spring.position(t));
    if (settled) done();
    else frameId = requestAnimationFrame(tick);
  };
  frameId = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frameId);
}

// Where a release sends the window: away on a long pull or a flick,
// otherwise back.
const closes = ({ height, offset, speed }: { height: number; offset: number; speed: number }) =>
  offset > height * CLOSE_AT || speed > FLICK;

// Follows a pull that starts downwards, stretches when pushed up, and on
// release closes the window or springs it back. Returns what ends it.
function pull(frame: HTMLElement, down: PointerEvent<HTMLElement>, close: () => void) {
  const place = placer(frame);
  const tracker = createVelocityTracker();
  let offset = 0;
  let stopGlide = nothing;
  const release = (up: globalThis.PointerEvent, canceled: boolean) => {
    const speed = canceled ? 0 : tracker.velocity(up.timeStamp);
    const height = frame.offsetHeight;
    const away = !canceled && closes({ height, offset, speed });
    stopGlide = glide(
      away
        ? { done: close, from: offset, place, speed: Math.max(speed, 0), to: height }
        : { done: nothing, from: offset, place, speed, to: 0 },
    );
  };
  const unbind = bindDrag(frame, down.nativeEvent, {
    cancelOnEscape: true,
    onEnd: release,
    onMove: ({ event, y }) => {
      tracker.add(event.timeStamp, y);
      const pulled = y - down.clientY;
      offset = pulled >= 0 ? pulled : -rubberBand(-pulled, STRETCH);
      place(offset);
    },
    // Sideways or upwards stays the page's.
    onStart: (moved) => moved.clientY - down.clientY > Math.abs(moved.clientX - down.clientX),
    threshold: dragThreshold,
  });
  return () => {
    unbind();
    stopGlide();
    place(0);
  };
}

// On a phone the chat fills the screen, so a view marked `data-parley-swipe`
// lets it go away the way a sheet does: the window follows a finger pulling
// down, then closes past a quarter of its height or on a flick, and springs
// back otherwise. A `data-parley-swipe-scroll` list scrolled away from its
// top scrolls instead.
export function useSwipeToClose(frameRef: RefObject<HTMLElement | null>, close: () => void) {
  const stop = useRef<() => void>(nothing);
  useEffect(() => () => stop.current(), []);
  return (event: PointerEvent<HTMLElement>) => {
    const frame = frameRef.current;
    if (frame === null || !pullable(event)) return;
    stop.current();
    stop.current = pull(frame, event, () => {
      close();
      stop.current();
    });
  };
}
