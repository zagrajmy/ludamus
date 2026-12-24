const controls = document.getElementById("print-controls");

type Control = HTMLInputElement | HTMLSelectElement;

const controlValue = (control: Control) =>
  control instanceof HTMLInputElement && control.type === "checkbox"
    ? control.checked
      ? control.value
      : ""
    : control.value;

const apply = (control: Control) => {
  const params = new URLSearchParams(globalThis.location.search);
  const value = controlValue(control);
  if (value) {
    params.set(control.name, value);
  } else {
    params.delete(control.name);
  }
  globalThis.location.search = params.toString();
};

const editedBeforeLoad = (control: Control) =>
  control instanceof HTMLSelectElement
    ? [...control.options].some((option) => option.selected !== option.defaultSelected)
    : control.type === "checkbox"
      ? control.checked !== control.defaultChecked
      : control.value !== control.defaultValue;

controls?.addEventListener("change", (event) => {
  const control = event.target;
  if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement)) return;
  if (!control.name) return;
  apply(control);
});

for (const control of controls?.querySelectorAll<Control>("select[name], input[name]") ?? []) {
  if (editedBeforeLoad(control)) {
    apply(control);
    break;
  }
}
