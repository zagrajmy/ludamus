import { Effect, Schema } from "effect";

import { FlashLevel } from "../../ui/flash-message.js";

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

const encodeFlashCookie = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Array(Schema.Struct({ level: FlashLevel, text: Schema.String }))
  )
);

export const writeFlashCookie = (notes: readonly FlashNote[]) =>
  notes.length === 0
    ? Effect.void
    : encodeFlashCookie(notes).pipe(
        Effect.orDie,
        Effect.flatMap((value) =>
          Effect.sync(() => {
            // oxlint-disable-next-line unicorn/no-document-cookie -- the server reads this flash on the next full load; the Cookie Store API is missing from Firefox and WebKit, which the suite also runs.
            document.cookie = `${FLASH_COOKIE}=${encodeURIComponent(value)}; Path=/; SameSite=Lax`;
          })
        )
      );
