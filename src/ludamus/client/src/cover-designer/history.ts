/**
 * Earlier designs the cover designer can start from: the sphere's latest
 * design of each event, newest first, from the Panel's cover-designs list
 * (gates/web/django/event/panel/views/cover_designs.py). Each is a button with
 * the cover it made, its event and its date.
 */
import type { HistoryParts } from "./parts";
import { loadPicture, type SavedDesign } from "./saved";

interface EarlierDesign {
  /** Same-origin addresses of the pictures the design names, by position. */
  assets: string[];
  created: string;
  design: SavedDesign;
  event: string;
  id: number;
  preview: string;
}

const fetchDesigns = async (url: string): Promise<EarlierDesign[]> => {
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

/** An earlier design with its pictures, a picture that will not load left null. */
interface Opened {
  earlier: EarlierDesign;
  pictures: (HTMLImageElement | null)[];
}

export class EarlierDesigns {
  private readonly parts: HistoryParts;
  private readonly url: string;
  /** The designs once fetched; null until then, so a failed fetch is tried again. */
  private designs: EarlierDesign[] | null = null;
  /** How many designs are loading their pictures; the list is busy meanwhile. */
  private loading = 0;

  constructor(parts: HistoryParts, url: string) {
    this.parts = parts;
    this.url = url;
  }

  /** Fetches the designs once and lists them; rejects when they do not come. */
  async load(): Promise<void> {
    if (this.designs) return;
    const designs = await fetchDesigns(this.url);
    this.designs = designs;
    this.parts.section.hidden = designs.length === 0;
    this.parts.list.replaceChildren(
      ...designs.map((design, index) => itemFor(this.parts.item, design, index)),
    );
  }

  /** The design at `index` with its pictures, the list marked busy until they are in. */
  async open(index: number): Promise<Opened | null> {
    const earlier = this.designs?.[index];
    if (!earlier) return null;
    const { list } = this.parts;
    this.loading += 1;
    list.setAttribute("aria-busy", "true");
    try {
      return { earlier, pictures: await Promise.all(earlier.assets.map(loadPicture)) };
    } finally {
      this.loading -= 1;
      list.setAttribute("aria-busy", String(this.loading > 0));
    }
  }
}
