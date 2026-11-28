/**
 * Earlier designs the cover designer can start from: the sphere's latest
 * design of each event, newest first, from the Panel's cover-designs list
 * (gates/web/django/event/panel/views/cover_designs.py). Each is a button with
 * the cover it made, its event and its date.
 */
import type { SavedDesign } from "./saved";

export interface EarlierDesign {
  /** Same-origin addresses of the pictures the design names, by position. */
  assets: string[];
  created: string;
  design: SavedDesign;
  event: string;
  id: number;
  preview: string;
}

export const fetchDesigns = async (url: string): Promise<EarlierDesign[]> => {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`cover designer: designs answered ${response.status}`);
  const body = (await response.json()) as { designs: EarlierDesign[] };
  return body.designs;
};

const dateOf = (iso: string): string =>
  new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
    dateStyle: "medium",
  }).format(new Date(iso));

const itemFor = (template: HTMLTemplateElement, design: EarlierDesign, index: number) => {
  const item = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
  const button = item.querySelector<HTMLButtonElement>("button")!;
  button.dataset.index = String(index);
  item.querySelector<HTMLImageElement>("img")!.src = design.preview;
  item.querySelector<HTMLElement>("[data-cover-designer-history-name]")!.textContent = design.event;
  item.querySelector<HTMLElement>("[data-cover-designer-history-date]")!.textContent = dateOf(
    design.created,
  );
  return item;
};

export const renderHistory = (
  list: HTMLElement,
  template: HTMLTemplateElement,
  designs: readonly EarlierDesign[],
): void => {
  list.replaceChildren(...designs.map((design, index) => itemFor(template, design, index)));
};
