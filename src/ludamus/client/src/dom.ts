export const targetElement = (event: Event) =>
  event.target instanceof Element ? event.target : null;

export const closestTarget = (event: Event, selector: string) =>
  targetElement(event)?.closest<HTMLElement>(selector) ?? null;

export const targetsInside = (event: Event, root: Element) =>
  event.target instanceof Node && root.contains(event.target);

export const inputById = (id: string) => {
  const element = document.getElementById(id);
  return element instanceof HTMLInputElement ? element : null;
};

export const cloneOf = <T extends Element>(element: T) => document.importNode(element, true);

export const cloneTemplate = <T extends Element>(template: HTMLTemplateElement) =>
  cloneOf(template.content.querySelector<T>("*")!);

/** The payload of a custom event; undefined when a plain event took its name. */
export const eventDetail = (event: Event) =>
  event instanceof CustomEvent ? event.detail : undefined;
