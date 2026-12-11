import { Cause, Effect } from "effect";

const MOUNT_ATTEMPTS = 60;

const startScripts = Effect.fn("Enhancements.startScripts")(
  function* startScripts(
    options: Readonly<{ onDay: (date: string) => void; signal: AbortSignal }>
  ) {
    const { onDay, signal } = options;
    const lanes = document.querySelector<HTMLElement>(".room-lanes");
    const rail = document.querySelector<HTMLElement>(".schedule-rail");

    const [roomLanes, scheduleRail, scheduleNow] = yield* Effect.all(
      [
        Effect.promise(() => import("../../../event-page/room-lanes.js")),
        rail === null
          ? Effect.succeed(null)
          : Effect.promise(
              () => import("../../../event-page/schedule-rail.js")
            ),
        Effect.promise(() => import("../../../event-page/schedule-now.js")),
      ],
      { concurrency: "unbounded" }
    );

    if (signal.aborted) {
      return;
    }

    if (lanes !== null) {
      roomLanes.startRoomLanes({ lanes, onDay, signal });
    }

    if (rail !== null && scheduleRail !== null) {
      scheduleRail.startScheduleRail(rail, signal);
    }

    scheduleNow.startScheduleNow(signal);
  }
);

const startSafely = (
  options: Readonly<{ onDay: (date: string) => void; signal: AbortSignal }>
) =>
  startScripts(options).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        reportError(Cause.squash(cause));
      })
    )
  );

export const startEnhancements = (onDay: (date: string) => void) => {
  const controller = new AbortController();
  const { signal } = controller;
  let attempts = 0;

  const mount = () => {
    if (signal.aborted) {
      return;
    }

    if (document.querySelector("[data-compact-schedule]") === null) {
      attempts += 1;

      if (attempts < MOUNT_ATTEMPTS) {
        requestAnimationFrame(mount);
      }

      return;
    }

    Effect.runFork(startSafely({ onDay, signal }));
  };

  requestAnimationFrame(mount);

  return () => {
    controller.abort();
  };
};
