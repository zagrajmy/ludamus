import "@ui-sdk/web/combobox";

import { normalizeText } from "./text";

const fill = (template: string | undefined, label: string) =>
  (template ?? "{label}").replace("{label}", () => label);

const nameRemoveButton = (chip: Element, template: string | undefined) => {
  const name = fill(template, chip.getAttribute("aria-label") ?? "");
  const button = chip.querySelector("button");
  if (button && button.getAttribute("aria-label") !== name) {
    button.setAttribute("aria-label", name);
  }
};

const nameRemoveButtons = (combobox: HTMLElement) => {
  for (const chip of combobox.querySelectorAll("ui-combobox-chip")) {
    nameRemoveButton(chip, combobox.dataset.removeLabel);
  }
};

const labelIdOf = (input: HTMLInputElement) => {
  const label = input.labels?.[0];
  if (!label) return;
  label.id ||= `${input.id}-label`;
  return label.id;
};

const nameChips = (combobox: HTMLElement) => {
  const input = combobox.querySelector("input");
  const labelId = input ? labelIdOf(input) : undefined;
  if (!labelId) return;
  combobox.querySelector("ui-combobox-chips")?.setAttribute("aria-labelledby", labelId);
};

const resultsCount = (combobox: HTMLElement, count: number) =>
  `${combobox.dataset.resultsLabel ?? ""}: ${count}`;

const wired = new WeakSet<HTMLElement>();

const wire = (root: ParentNode) => {
  for (const combobox of root.querySelectorAll("ui-combobox")) {
    if (!Object.hasOwn(combobox.dataset, "comboboxChips") || wired.has(combobox)) continue;
    wired.add(combobox);
    combobox.filter = (item, query) =>
      [item.label, ...(item.keywords ?? [])].some((text) =>
        normalizeText(text).includes(normalizeText(query.trim())),
      );
    combobox.announcement = (change) => {
      if (change.type === "removed") return fill(combobox.dataset.removedLabel, change.label);
      if (change.loading || change.count === 0) return null;
      return resultsCount(combobox, change.count);
    };
    new MutationObserver(() => nameRemoveButtons(combobox)).observe(combobox, {
      attributeFilter: ["aria-label"],
      attributes: true,
      childList: true,
      subtree: true,
    });
    nameRemoveButtons(combobox);
    nameChips(combobox);
  }
};

document.addEventListener("htmx:load", (event) => {
  if (event.target instanceof Element) wire(event.target.parentNode ?? event.target);
});

await customElements.whenDefined("ui-combobox");
wire(document);
