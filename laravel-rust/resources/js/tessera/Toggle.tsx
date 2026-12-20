import type { ComponentProps, ReactNode } from "react";

import { Toggle } from "@ui-sdk/react/toggle";

/**
 * A `<button aria-pressed>` that is not one of Tessera's: the page's own classes are its look,
 * as `Pressable` is for a plain button. For an on/off a Django template writes by hand (a
 * session's bookmark). `pressed` follows the page's state; a press asks `onPressedChange`.
 */
export function ToggleButton(
  props: Omit<ComponentProps<typeof Toggle>, "render" | "className" | "children"> & {
    className?: string;
    children?: ReactNode;
  },
) {
  return <Toggle {...props} />;
}
