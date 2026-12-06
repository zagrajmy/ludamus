import { Effect } from "effect";
import { load } from "foldkit/navigation";

import { isLeaving, writeFlashCookie } from "./leaving.js";
import type { FlashNote } from "./leaving.js";

export { FLASH_COOKIE, watchForLeaving } from "./leaving.js";

export type { FlashNote } from "./leaving.js";

export const navigateWithFlash = (
  href: string,
  notes: readonly FlashNote[]
): Effect.Effect<void> =>
  writeFlashCookie(notes).pipe(
    Effect.andThen(
      Effect.suspend(() => (isLeaving() ? Effect.void : load(href)))
    )
  );

export const reloadWithFlash = (notes: readonly FlashNote[]) =>
  Effect.suspend(() =>
    navigateWithFlash(
      `${window.location.pathname}${window.location.search}`,
      notes
    )
  );
