import type { ElementType, Key } from "react";

import { jsxs as reactJsxs } from "react/jsx-runtime";

import { type ElementProps, joinText } from "./join-text";

export { Fragment, jsx } from "react/jsx-runtime";

export const jsxs = (type: ElementType, props: ElementProps, key?: Key) =>
  reactJsxs(type, joinText(props), key);
