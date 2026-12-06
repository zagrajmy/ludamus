import { Effect } from "effect";

import type { FlashLevel } from "../../ui/flash-message.js";

export const FLASH_COOKIE = "flash";

export type FlashNote = Readonly<{ level: FlashLevel; text: string }>;

const LEAVING = "panelLeaving";

const markLeaving = () => {
  document.documentElement.dataset[LEAVING] = "1";
};

// NOTE: a download or a cancelled unload also fires beforeunload and leaves
// the page in place; the next pointer or key press proves the viewer stayed.
const markStayed = () => {
  delete document.documentElement.dataset[LEAVING];
};

export const watchForLeaving = Effect.sync(() => {
  window.addEventListener("beforeunload", markLeaving);
  window.addEventListener("pointerdown", markStayed, { capture: true });
  window.addEventListener("keydown", markStayed, { capture: true });
});

export const isLeaving = () =>
  document.documentElement.dataset[LEAVING] === "1";

export const writeFlashCookie = (notes: readonly FlashNote[]) =>
  Effect.sync(() => {
    if (notes.length > 0) {
      // oxlint-disable-next-line unicorn/no-document-cookie -- the server reads this flash on the next full load; the Cookie Store API is missing from Firefox and WebKit, which the suite also runs.
      document.cookie = `${FLASH_COOKIE}=${encodeURIComponent(JSON.stringify(notes))}; Path=/; SameSite=Lax`;
    }
  });
