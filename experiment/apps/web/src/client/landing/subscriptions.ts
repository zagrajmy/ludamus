import { Duration, Effect, Schedule, Stream } from "effect";

import { LandingMessage } from "./message.js";

const ADVANCE_EVERY = Duration.seconds(6);

const MIN_VISIBLE_FRACTION = 0.3;

const isStageVisible = () => {
  const stage = document.querySelector("#scena");

  if (stage === null) {
    return false;
  }

  const box = stage.getBoundingClientRect();

  const visible =
    Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0);

  return visible >= box.height * MIN_VISIBLE_FRACTION;
};

const canAdvance = () =>
  !document.hidden &&
  !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
  isStageVisible();

export const actTicks = Stream.fromEffectSchedule(
  Effect.sync(() => LandingMessage.AdvancedAct()),
  Schedule.spaced(ADVANCE_EVERY)
).pipe(Stream.filter(canAdvance));
