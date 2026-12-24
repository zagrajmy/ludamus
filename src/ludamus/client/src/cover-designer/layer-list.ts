import { type Layer, layerName } from "./layers";
import { cloneTemplate } from "../dom";

export interface RowLabels {
  /** Names a text with no words yet. */
  empty: string;
  /** "Remove “{name}”": the remove button's name, with the layer's name put in. */
  remove: string;
}

const rowFrom = (template: HTMLTemplateElement) => cloneTemplate<HTMLElement>(template);

const fillRow = (
  row: Element,
  layer: Layer,
  index: number,
  current: boolean,
  labels: RowLabels,
) => {
  const words = layerName(layer);
  const name = words || labels.empty;
  const pick = row.querySelector<HTMLButtonElement>('[data-cover-designer-action="select-layer"]')!;
  pick.textContent = name;
  pick.dataset.index = String(index);
  pick.toggleAttribute("data-empty", words === "");
  pick.setAttribute("aria-current", String(current));
  const remove = row.querySelector<HTMLButtonElement>(
    '[data-cover-designer-action="remove-layer"]',
  )!;
  remove.dataset.index = String(index);
  remove.setAttribute("aria-label", labels.remove.replace("{name}", name));
};

export const syncLayerList = (
  list: HTMLElement,
  template: HTMLTemplateElement,
  layers: readonly Layer[],
  selected: number,
  labels: RowLabels,
) => {
  if (list.children.length !== layers.length) {
    list.replaceChildren(...layers.map(() => rowFrom(template)));
  }
  for (const [index, layer] of layers.entries()) {
    fillRow(list.children[index]!, layer, index, index === selected, labels);
  }
};
