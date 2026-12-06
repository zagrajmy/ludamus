import { Effect } from "effect";

import type { FlashLevel } from "../../ui/flash-message.js";

export const FLASH_COOKIE = "flash";

export type FlashNote = Readonly<{ level: FlashLevel; text: string }>;

const LEAVING = "data-panel-leaving";

const markLeaving = () => {
  document.documentElement.setAttribute(LEAVING, "");
};

const markStayed = () => {
  document.documentElement.removeAttribute(LEAVING);
};

export const watchForLeaving = Effect.sync(() => {
  window.addEventListener("beforeunload", markLeaving);
  window.addEventListener("pointerdown", markStayed, { capture: true });
  window.addEventListener("keydown", markStayed, { capture: true });
});

export const isLeaving = () => document.documentElement.hasAttribute(LEAVING);

export const writeFlashCookie = (notes: readonly FlashNote[]) =>
  Effect.sync(() => {
    if (notes.length > 0) {
      // oxlint-disable-next-line unicorn/no-document-cookie -- the server reads this flash on the next full load; the Cookie Store API is missing from Firefox and WebKit, which the suite also runs.
      document.cookie = `${FLASH_COOKIE}=${encodeURIComponent(JSON.stringify(notes))}; Path=/; SameSite=Lax`;
    }
  });
