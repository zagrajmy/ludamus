const parse = (spec: string, showOnMatch: boolean) => {
  const [name, values = ""] = spec.split("=", 2);
  if (!name) return;
  return { name, showOnMatch, values: new Set(values.split(" ").filter(Boolean)) };
};

const conditionOf = (el: HTMLElement) => {
  if (el.dataset.showWhen !== undefined) return parse(el.dataset.showWhen, true);
  if (el.dataset.hideWhen !== undefined) return parse(el.dataset.hideWhen, false);
  return;
};

const valueOf = (form: HTMLFormElement, name: string) => {
  const control = form.elements.namedItem(name);
  if (control instanceof RadioNodeList || control instanceof HTMLSelectElement) {
    return control.value;
  }
  return control instanceof HTMLInputElement ? control.value : "";
};

const disabledHere = new WeakSet<Element>();

type Toggleable = HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const setOut = (control: HTMLOptionElement | Toggleable, out: boolean) => {
  if (out && !control.disabled) {
    control.disabled = true;
    disabledHere.add(control);
  } else if (!out && disabledHere.has(control)) {
    control.disabled = false;
    disabledHere.delete(control);
  }
};

const handOffSelection = (option: HTMLOptionElement) => {
  if (!option.selected) return;
  let next = option.nextElementSibling;
  while (next instanceof HTMLOptionElement && next.disabled) next = next.nextElementSibling;
  if (next instanceof HTMLOptionElement) next.selected = true;
};

const apply = (el: HTMLElement, shown: boolean) => {
  el.hidden = !shown;
  if (el instanceof HTMLOptionElement) {
    setOut(el, !shown);
    if (!shown) handOffSelection(el);
    return;
  }
  for (const control of el.querySelectorAll<Toggleable>("button, input, select, textarea")) {
    setOut(control, !shown);
  }
};

const sync = (form: HTMLFormElement) => {
  for (const el of form.querySelectorAll<HTMLElement>("[data-show-when], [data-hide-when]")) {
    const condition = conditionOf(el);
    if (!condition) continue;
    const matches = condition.values.has(valueOf(form, condition.name));
    apply(el, matches === condition.showOnMatch);
  }
};

const forms = new Set<HTMLFormElement>();
for (const el of document.querySelectorAll<HTMLElement>("[data-show-when], [data-hide-when]")) {
  const form = el.closest("form");
  if (form) forms.add(form);
}
for (const form of forms) {
  form.addEventListener("change", () => sync(form));
  sync(form);
}
