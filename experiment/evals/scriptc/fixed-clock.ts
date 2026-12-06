import { Clock, Effect } from "effect";

const NANOS_PER_MILLI = 1_000_000n;

export const fixedClock =
  (millis: number) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) => {
    const nanos = BigInt(millis) * NANOS_PER_MILLI;

    return Effect.provideService(self, Clock.Clock, {
      currentTimeMillis: Effect.succeed(millis),
      currentTimeMillisUnsafe: () => millis,
      currentTimeNanos: Effect.succeed(nanos),
      currentTimeNanosUnsafe: () => nanos,
      monotonicTimeNanos: Effect.succeed(nanos),
      monotonicTimeNanosUnsafe: () => nanos,
      sleep: () => Effect.void,
    });
  };
