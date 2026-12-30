import type { ReactNode } from "react";

export type ElementProps = { children?: ReactNode };

const isText = (child: ReactNode): child is string | number =>
  typeof child === "string" || typeof child === "number";

const isNothing = (child: ReactNode) =>
  child === null || child === undefined || typeof child === "boolean";

/**
 * `{day}, {hour}` reaches React as three texts, which it keeps apart in the page. The browser
 * then sets each on its own, a hair away from where one text would stand, and every gap costs
 * a comment in the server's HTML. Texts that touch become one; the places they leave stay
 * empty, so every element keeps its position and its state.
 */
export function joinText(props: ElementProps) {
  if (!Array.isArray(props.children)) return props;
  const given: readonly ReactNode[] = props.children;
  const children = [...given];
  let first = -1;
  let text = "";
  let joined = false;
  for (const [index, child] of given.entries()) {
    if (isText(child)) {
      if (first === -1) {
        first = index;
        text = String(child);
      } else {
        text += String(child);
        children[first] = text;
        children[index] = null;
        joined = true;
      }
    } else if (!isNothing(child)) {
      first = -1;
    }
  }
  return joined ? { ...props, children } : props;
}
