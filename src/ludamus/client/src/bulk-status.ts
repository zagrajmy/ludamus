const update = () => {
  const form = document.getElementById("bulk-status-form");
  if (!(form instanceof HTMLFormElement)) return;
  const boxes = document.querySelectorAll<HTMLInputElement>(".bulk-row-checkbox");
  const checked = document.querySelectorAll(".bulk-row-checkbox:checked").length;
  const count = document.getElementById("bulk-selected-count");
  if (count) count.textContent = String(checked);
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-bulk-action]")) {
    button.disabled = checked === 0;
  }
  const selectAll = document.getElementById("bulk-select-all");
  if (selectAll instanceof HTMLInputElement) {
    selectAll.indeterminate = checked > 0 && checked < boxes.length;
    selectAll.checked = boxes.length > 0 && checked === boxes.length;
  }
};

document.addEventListener("change", (event) => {
  const { target } = event;
  if (!(target instanceof HTMLInputElement)) return;
  if (target.id === "bulk-select-all") {
    for (const box of document.querySelectorAll<HTMLInputElement>(".bulk-row-checkbox")) {
      box.checked = target.checked;
    }
    update();
  } else if (target.classList.contains("bulk-row-checkbox")) {
    update();
  }
});

document.body.addEventListener("htmx:afterSwap", update);
update();
