import type { ChangeEvent, ComponentProps, CSSProperties } from "react";

import { useState } from "react";

import { cx } from "./cx";

const LOOK =
  "h-5 cursor-pointer appearance-none bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50 [&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-[linear-gradient(to_right,var(--color-primary)_var(--fill,50%),var(--color-border)_var(--fill,50%))] [&::-webkit-slider-thumb]:-mt-[5px] [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-bg-secondary [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:shadow-sm [&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-border [&::-moz-range-progress]:h-1.5 [&::-moz-range-progress]:rounded-full [&::-moz-range-progress]:bg-primary [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-bg-secondary [&::-moz-range-thumb]:bg-primary [&::-moz-range-thumb]:shadow-sm";

const share = (value: number, min: number, max: number) =>
  max > min ? `${((value - min) / (max - min)) * 100}%` : "0%";

/**
 * Django's `{% tessera_range %}`: a slider that paints its track filled up to its value. The
 * fill is `--fill`, which Django's `range.ts` sets and this component keeps itself.
 *
 * NOTE: the native element, not `@ui-sdk/react/slider`: that one draws its own track and thumb
 * around a hidden input, and the look here is written against the browser's slider parts.
 */
export function Range({
  min = 0,
  max = 100,
  value,
  defaultValue,
  onChange,
  className,
  ...rest
}: Omit<ComponentProps<"input">, "type" | "min" | "max" | "value" | "defaultValue"> & {
  min?: number;
  max?: number;
  value?: number;
  defaultValue?: number;
}) {
  const [own, setOwn] = useState(defaultValue ?? (min + max) / 2);
  const shown = value ?? own;
  return (
    <input
      {...rest}
      type="range"
      data-range=""
      min={min}
      max={max}
      value={value}
      defaultValue={value === undefined ? defaultValue : undefined}
      onChange={(event: ChangeEvent<HTMLInputElement>) => {
        setOwn(Number(event.currentTarget.value));
        onChange?.(event);
      }}
      style={{ "--fill": share(shown, min, max) } as CSSProperties}
      className={cx(LOOK, className)}
    />
  );
}
