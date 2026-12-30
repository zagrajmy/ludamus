import type { ElementType, Key } from "react";

import { jsxDEV as reactJsxDev, type JSXSource } from "react/jsx-dev-runtime";

import { type ElementProps, joinText } from "./join-text";

export { Fragment } from "react/jsx-dev-runtime";

export const jsxDEV = (
  type: ElementType,
  props: ElementProps,
  key: Key | undefined,
  isStatic: boolean,
  source?: JSXSource,
) => reactJsxDev(type, isStatic ? joinText(props) : props, key, isStatic, source);
