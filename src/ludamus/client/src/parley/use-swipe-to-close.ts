import { bindDrag, dragThreshold } from "@ui-sdk/core";
import { createVelocityTracker, rubberBand, solveSpring } from "@ui-sdk/core/gesture";
import { type PointerEvent, type RefObject, useEffect, useRef } from "react";

import { FLOATING } from "./use-floating-window";

const CLOSE_AT = 0.25;
const FLICK = 0.4;
const STRETCH = 40;
const SPRING_RESPONSE = 0.3;
const SETTLED_PX = 0.5;
const SETTLED_SPEED = 0.02;

const nothing = () => null;

const placer = (frame: HTMLElement) => (px: number) => {
  frame.style.translate = px === 0 ? "" : `0 ${px}px`;
};

function scrolledDown(target: Element) {
  const scroller = target.closest<HTMLElement>("[data-parley-swipe-scroll]");
  return scroller !== null && scroller.scrollTop > 0;
}

function pullable(event: PointerEvent<HTMLElement>) {
  const { target } = event;
  return (
    target instanceof Element &&
    mainPress(event) &&
    target.closest("[data-parley-swipe]") !== null &&
    onPhone(target)
  );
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

function glide({ done, from, place, speed, to }: Glide) {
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

const closes = ({ height, offset, speed }: { height: number; offset: number; speed: number }) =>
  offset > height * CLOSE_AT || speed > FLICK;

function pull(frame: HTMLElement, down: PointerEvent<HTMLElement>, close: () => void) {
  const place = placer(frame);
  const tracker = createVelocityTracker();
  let offset = 0;
  let stopGlide: () => void = nothing;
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
    onStart: (moved) => moved.clientY - down.clientY > Math.abs(moved.clientX - down.clientX),
    threshold: dragThreshold,
  });
  return () => {
    unbind();
    stopGlide();
    place(0);
  };
}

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
