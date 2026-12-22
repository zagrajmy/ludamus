// The scripts start only once the page has loaded (assets.rs), and another script may change
// the server-rendered page before they hydrate it: one that adds a node would make React
// discard the whole page and draw it again, losing what that script added, the scroll position
// and any focus. The page's head script (app.html) notes such nodes; they leave the page for
// the hydration and come back, with the scroll positions they held, once it is done. The
// hydration runs in one task (app.tsx), so no script can add a node while it is under way.

type Noted = { observer: MutationObserver; added: Node[] };
type Aside = { node: Node; parent: Node; next: Node | null };

declare global {
  interface Window {
    // Set by app.html's head script.
    preHydrationNodes?: Noted;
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
