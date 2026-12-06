import { Effect } from "effect";

import { isLeaving, writeFlashCookie } from "../../panel/leaving.js";
import type { FlashNote } from "../../panel/leaving.js";

export type Departure = Readonly<{
  href: string;
  notes: readonly FlashNote[];
}>;

export const leave = (departure: Departure) =>
  writeFlashCookie(departure.notes).pipe(
    Effect.andThen(
      Effect.suspend(() =>
        isLeaving()
          ? Effect.void
          : Effect.sync(() => {
              window.location.assign(departure.href);
            })
      )
    )
  );

export const here = () =>
  `${window.location.pathname}${window.location.search}`;
