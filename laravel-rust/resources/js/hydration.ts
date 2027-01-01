type Noted = { observer: MutationObserver; added: Node[] };
type Aside = { node: Node; parent: Node; next: Node | null };

declare global {
  interface Window {
    preHydrationNodes?: Noted;
    preHydrationFields?: Set<EventTarget>;
    earlyMenuPress?: Element | null;
  }
}

let aside: Aside[] = [];
let scrolled: [Element, number][] = [];

const scrolledAncestors = (node: Node): [Element, number][] => {
  const found: [Element, number][] = [];
  for (let element = node.parentElement; element !== null; element = element.parentElement) {
    if (element.scrollTop > 0) found.push([element, element.scrollTop]);
  }
  return found;
};

/** Right before hydrating: the nodes other scripts added leave the page. */
export function setAsideAddedNodes(): void {
  const noted = window.preHydrationNodes;
  if (noted === undefined) return;
  window.preHydrationNodes = undefined;
  for (const record of noted.observer.takeRecords()) noted.added.push(...record.addedNodes);
  noted.observer.disconnect();
  const live = noted.added.filter((node) => node.isConnected);
  const outermost = live.filter(
    (node) => !live.some((other) => other !== node && other.contains(node)),
  );
  scrolled = outermost.flatMap(scrolledAncestors);
  aside = outermost.flatMap((node) =>
    node.parentNode === null ? [] : [{ node, parent: node.parentNode, next: node.nextSibling }],
  );
  for (const { node } of aside) node.parentNode?.removeChild(node);
}

/** The page has hydrated: the set-aside nodes and the scroll positions come back. */
export function restoreAddedNodes(): void {
  for (const { node, parent, next } of aside) {
    if (!parent.isConnected) continue;
    parent.insertBefore(node, next?.parentNode === parent ? next : null);
  }
  for (const [element, top] of scrolled) element.scrollTop = top;
  aside = [];
  scrolled = [];
}

const enter = (
  field: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  value: string,
): void => {
  const native = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value");
  native?.set?.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
  if (field instanceof HTMLSelectElement) {
    field.dispatchEvent(new Event("change", { bubbles: true }));
  }
};

/** Whether a menu's button was pressed before its menu worked; asked once, when it does. */
export const takeEarlyMenuPress = (button: Element): boolean => {
  if (window.earlyMenuPress !== button) return false;
  window.earlyMenuPress = null;
  return true;
};

/**
 * Right before hydrating: what people entered so far. The returned function enters it again, text
 * the field kept included: its component has not heard of it (MarkdownTextarea paints a copy).
 */
export function keepEnteredFields(): () => void {
  const fields = window.preHydrationFields ?? new Set();
  window.preHydrationFields = undefined;
  const entered = [...fields].flatMap((field): (() => void)[] => {
    if (
      field instanceof HTMLInputElement &&
      (field.type === "checkbox" || field.type === "radio")
    ) {
      const { checked } = field;
      return [
        () => {
          if (field.checked !== checked) field.click();
        },
      ];
    }
    if (field instanceof HTMLInputElement && field.type === "file") {
      return [() => field.dispatchEvent(new Event("change", { bubbles: true }))];
    }
    if (field instanceof HTMLSelectElement) {
      const { value } = field;
      return [() => enter(field, value)];
    }
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      const { value } = field;
      return [
        () => {
          enter(field, value);
        },
      ];
    }
    return [];
  });
  return () => {
    for (const again of entered) again();
  };
}
