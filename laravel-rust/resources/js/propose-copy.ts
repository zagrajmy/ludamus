// Django's `propose-copy.ts`: fill the session step's form from an earlier session, and put
// back what was there. The form's controls are uncontrolled, so this writes to the DOM as the
// proposer would, and a write-in kept as chips is reset through its mirror's event.

export type CopyValue = string[] | boolean | string | null;
export type CopyValues = Record<string, CopyValue>;

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const asText = (value: CopyValue): string => (typeof value === "string" ? value : "");

const isChipsMirror = (el: Element): el is HTMLInputElement =>
  el instanceof HTMLInputElement && el.dataset.writeInMirror !== undefined;

const isControl = (el: Element): el is Control =>
  el instanceof HTMLInputElement ||
  el instanceof HTMLSelectElement ||
  el instanceof HTMLTextAreaElement;

const controls = (form: HTMLFormElement, name: string): Control[] =>
  [...form.elements]
    .filter(isControl)
    .filter(
      (el) => el.name === name && el.type !== "file" && (el.type !== "hidden" || isChipsMirror(el)),
    );

export const readControls = (form: HTMLFormElement, names: string[]): CopyValues =>
  Object.fromEntries(
    names.map((name) => {
      const els = controls(form, name);
      const boxes = els.filter(
        (el): el is HTMLInputElement =>
          el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio"),
      );
      if (boxes.length > 1 || name.endsWith("[]") || boxes.some((box) => "multi" in box.dataset)) {
        return [name, boxes.filter((box) => box.checked).map((box) => box.value)];
      }
      if (boxes.length === 1) return [name, boxes[0].checked];
      return [name, els[0]?.value ?? ""];
    }),
  );

export const writeControls = (form: HTMLFormElement, values: CopyValues): void => {
  for (const [name, value] of Object.entries(values)) {
    const els = controls(form, name);
    for (const el of els) {
      if (isChipsMirror(el)) {
        el.dispatchEvent(new CustomEvent("write-in:set", { detail: asText(value) }));
        continue;
      }
      if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
        el.checked = Array.isArray(value)
          ? value.includes(el.value)
          : (value === true && els.length === 1) || value === el.value;
      } else if (el instanceof HTMLSelectElement) {
        const wanted = asText(value);
        el.value = [...el.options].some((option) => option.value === wanted) ? wanted : "";
      } else {
        el.value = Array.isArray(value) ? value.join(", ") : asText(value);
      }
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
};
