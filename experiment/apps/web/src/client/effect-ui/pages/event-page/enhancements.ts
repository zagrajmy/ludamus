import { startRoomLanes } from "../../../event-page/room-lanes.js";
import { startScheduleNow } from "../../../event-page/schedule-now.js";
import { startScheduleRail } from "../../../event-page/schedule-rail.js";

const MOUNT_ATTEMPTS = 60;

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

    const lanes = document.querySelector<HTMLElement>(".room-lanes");

    if (lanes !== null) {
      startRoomLanes({ lanes, onDay, signal });
    }

    const rail = document.querySelector<HTMLElement>(".schedule-rail");

    if (rail !== null) {
      startScheduleRail(rail, signal);
    }

    startScheduleNow(signal);
  };

  requestAnimationFrame(mount);

  return () => {
    controller.abort();
  };
};
