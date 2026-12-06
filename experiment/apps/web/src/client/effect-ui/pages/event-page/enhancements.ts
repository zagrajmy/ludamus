const MOUNT_ATTEMPTS = 60;

const startScripts = async (
  options: Readonly<{ onDay: (date: string) => void; signal: AbortSignal }>
) => {
  const { onDay, signal } = options;
  const lanes = document.querySelector<HTMLElement>(".room-lanes");
  const rail = document.querySelector<HTMLElement>(".schedule-rail");

  const [roomLanes, scheduleRail, scheduleNow] = await Promise.all([
    lanes === null ? null : import("../../../event-page/room-lanes.js"),
    rail === null ? null : import("../../../event-page/schedule-rail.js"),
    import("../../../event-page/schedule-now.js"),
  ]);

  if (signal.aborted) {
    return;
  }

  if (lanes !== null && roomLanes !== null) {
    roomLanes.startRoomLanes({ lanes, onDay, signal });
  }

  if (rail !== null && scheduleRail !== null) {
    scheduleRail.startScheduleRail(rail, signal);
  }

  scheduleNow.startScheduleNow(signal);
};

const startSafely = async (
  options: Readonly<{ onDay: (date: string) => void; signal: AbortSignal }>
) => {
  try {
    await startScripts(options);
  } catch (error) {
    reportError(error);
  }
};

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

    void startSafely({ onDay, signal });
  };

  requestAnimationFrame(mount);

  return () => {
    controller.abort();
  };
};
