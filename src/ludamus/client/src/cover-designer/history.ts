import type { HistoryParts } from "./parts";
import { loadPicture, type SavedDesign } from "./saved";
import { cloneTemplate } from "../dom";

interface EarlierDesign {
  assets: string[];
  created: string;
  design: SavedDesign;
  event: string;
  id: number;
  preview: string;
}

const fetchDesigns = async (url: string) => {
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`cover designer: designs answered ${response.status}`);
  const body: { designs: EarlierDesign[] } = await response.json();
  return body.designs;
};

const dateOf = (iso: string) =>
  new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
    dateStyle: "medium",
  }).format(new Date(iso));

const itemFor = (template: HTMLTemplateElement, design: EarlierDesign, index: number) => {
  const item = cloneTemplate<HTMLElement>(template);
  const button = item.querySelector<HTMLButtonElement>("button")!;
  button.dataset.index = String(index);
  item.querySelector<HTMLImageElement>("img")!.src = design.preview;
  item.querySelector<HTMLElement>("[data-cover-designer-history-name]")!.textContent = design.event;
  item.querySelector<HTMLElement>("[data-cover-designer-history-date]")!.textContent = dateOf(
    design.created,
  );
  return item;
};

export class EarlierDesigns {
  private readonly parts: HistoryParts;
  private readonly url: string;
  private designs: EarlierDesign[] | null = null;
  private loading = 0;

  constructor(parts: HistoryParts, url: string) {
    this.parts = parts;
    this.url = url;
  }

  /** Fetches the designs once and lists them; rejects when they do not come. */
  async load() {
    if (this.designs) return;
    const designs = await fetchDesigns(this.url);
    this.designs = designs;
    this.parts.section.hidden = designs.length === 0;
    this.parts.list.replaceChildren(
      ...designs.map((design, index) => itemFor(this.parts.item, design, index)),
    );
  }

  /** The design at `index` with its pictures, the list marked busy until they are in. */
  async open(index: number) {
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
