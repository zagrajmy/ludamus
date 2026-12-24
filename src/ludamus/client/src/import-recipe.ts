import slugifyLib from "slugify";
import { cloneOf, eventDetail } from "./dom";

const NEW_FIELD_TARGETS = new Set(["personal-field", "session-field"]);
const AVAILABILITY_TARGET = "session.availability";
const DURATION_TARGET = "session.duration";
const ENTITY_TARGETS = new Set(["category", "track"]);

function rowElement(selector: string, row: string) {
  return document.querySelector<HTMLElement>(`${selector}[data-row="${row}"]`);
}

function slugify(value: string) {
  return slugifyLib(value, { locale: "pl", lower: true, strict: true });
}

function pairedSlug(name: HTMLElement) {
  const slug = name.closest("[data-slug-scope]")?.querySelector("[data-recipe-slug]");
  return slug instanceof HTMLInputElement ? slug : null;
}

function syncSlug(name: HTMLInputElement) {
  const slug = pairedSlug(name);
  if (slug && !slug.dataset.edited) slug.value = slugify(name.value);
}

function syncTarget(select: HTMLSelectElement) {
  const row = select.dataset.row ?? "";
  rowElement(".recipe-setup", row)?.classList.toggle(
    "is-open",
    NEW_FIELD_TARGETS.has(select.value),
  );
  rowElement("[data-recipe-times]", row)?.classList.toggle(
    "hidden",
    select.value !== AVAILABILITY_TARGET,
  );
  rowElement("[data-recipe-entities]", row)?.classList.toggle(
    "hidden",
    !ENTITY_TARGETS.has(select.value),
  );
  rowElement("[data-recipe-durations]", row)?.classList.toggle(
    "hidden",
    select.value !== DURATION_TARGET,
  );
  rowElement("[data-recipe-overrides]", row)?.classList.toggle("hidden", select.value === "ignore");
}

function syncFieldType(select: HTMLSelectElement) {
  const options = rowElement("[data-recipe-options]", select.dataset.row ?? "");
  options?.classList.toggle("hidden", select.value === "text");
}

function addTime(button: HTMLElement) {
  const days = button.closest("[data-time-option]")?.querySelector("[data-time-rows]");
  const last = days?.querySelector<HTMLElement>("[data-time-row]:last-child");
  if (!days || !last) return;
  const clone = cloneOf(last);
  for (const input of clone.querySelectorAll<HTMLInputElement>("input")) {
    if (input.type !== "hidden") input.value = "";
  }
  days.append(clone);
}

function removeTime(button: HTMLElement) {
  const day = button.closest<HTMLElement>("[data-time-row]");
  const days = day?.parentElement;
  if (!day || !days) return;
  if (days.querySelectorAll("[data-time-row]").length > 1) {
    day.remove();
  } else {
    for (const input of day.querySelectorAll<HTMLInputElement>("input")) {
      if (input.type !== "hidden") input.value = "";
    }
  }
}

function addOverride(button: HTMLElement) {
  const rows = button
    .closest<HTMLElement>("[data-recipe-overrides]")
    ?.querySelector<HTMLElement>("[data-ov-rows]");
  const last = rows?.querySelector<HTMLElement>("[data-ov-row]:last-child");
  if (!rows || !last) return;
  const clone = cloneOf(last);
  for (const input of clone.querySelectorAll<HTMLInputElement>("input")) {
    input.value = "";
  }
  rows.append(clone);
}

function removeOverride(button: HTMLElement) {
  const row = button.closest<HTMLElement>("[data-ov-row]");
  const rows = row?.parentElement;
  if (!row || !rows) return;
  if (rows.querySelectorAll("[data-ov-row]").length > 1) {
    row.remove();
  } else {
    for (const input of row.querySelectorAll<HTMLInputElement>("input")) {
      input.value = "";
    }
  }
}

document.addEventListener("change", (e) => {
  const select = e.target;
  if (!(select instanceof HTMLSelectElement)) return;
  if ("recipeTarget" in select.dataset) syncTarget(select);
  else if ("recipeFieldtype" in select.dataset) syncFieldType(select);
});

document.addEventListener("input", (e) => {
  const input = e.target;
  if (!(input instanceof HTMLInputElement)) return;
  if ("recipeName" in input.dataset) syncSlug(input);
  else if ("recipeSlug" in input.dataset) input.dataset.edited = input.value ? "true" : "";
});

document.addEventListener("click", (e) => {
  if (!(e.target instanceof HTMLElement)) return;
  const timeAdd = e.target.closest<HTMLElement>("[data-time-add]");
  if (timeAdd) {
    e.preventDefault();
    addTime(timeAdd);
    return;
  }
  const timeRemove = e.target.closest<HTMLElement>("[data-time-remove]");
  if (timeRemove) {
    e.preventDefault();
    removeTime(timeRemove);
    return;
  }
  const ovAdd = e.target.closest<HTMLElement>("[data-ov-add]");
  if (ovAdd) {
    e.preventDefault();
    addOverride(ovAdd);
    return;
  }
  const ovRemove = e.target.closest<HTMLElement>("[data-ov-remove]");
  if (ovRemove) {
    e.preventDefault();
    removeOverride(ovRemove);
  }
});

function initRecipe() {
  for (const target of document.querySelectorAll<HTMLSelectElement>("[data-recipe-target]")) {
    syncTarget(target);
  }
  for (const fieldType of document.querySelectorAll<HTMLSelectElement>("[data-recipe-fieldtype]")) {
    syncFieldType(fieldType);
  }
  for (const row of document.querySelectorAll<HTMLElement>(
    "[data-recipe-row][data-confirmed='true']",
  )) {
    for (const slug of row.querySelectorAll<HTMLInputElement>("[data-recipe-slug]")) {
      if (slug.value) slug.dataset.edited = "true";
    }
  }
}

function initColumnKeys(root: HTMLElement) {
  const list = root.querySelector<HTMLElement>("[data-column-keys-list]");
  const select = root.querySelector<HTMLSelectElement>("[data-column-keys-select]");
  const addBtn = root.querySelector<HTMLButtonElement>("[data-column-keys-add]");
  const { name } = root.dataset;
  if (!list || !select || !addBtn || !name) return;

  const removeEmpty = () => {
    list.querySelector("[data-column-keys-empty]")?.remove();
  };

  const restoreEmptyIfNeeded = () => {
    if (list.querySelector("li:not([data-column-keys-empty])")) return;
    const empty = document.createElement("li");
    empty.dataset.columnKeysEmpty = "";
    empty.className = "text-xs text-foreground-muted";
    empty.textContent = root.dataset.emptyLabel ?? "";
    list.append(empty);
  };

  const addToDropdown = (value: string) => {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = value;
    select.append(opt);
  };

  const removeChip = (li: HTMLElement, value: string) => {
    li.remove();
    addToDropdown(value);
    restoreEmptyIfNeeded();
  };

  const buildChip = (value: string) => {
    const li = document.createElement("li");
    li.className =
      "inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-bg-secondary px-3 py-1 text-sm text-foreground-secondary";

    const hidden = document.createElement("input");
    hidden.type = "hidden";
    hidden.name = name;
    hidden.value = value;
    li.append(hidden);

    const label = document.createElement("span");
    label.className = "truncate";
    label.textContent = value;
    label.title = value;
    li.append(label);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.columnKeysRemove = "";
    btn.className =
      "ml-1 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-foreground-muted hover:bg-bg-tertiary hover:text-foreground";
    btn.setAttribute(
      "aria-label",
      (root.dataset.removeLabel ?? "Remove __COL__").replace("__COL__", value),
    );
    btn.textContent = "×";
    btn.addEventListener("click", () => removeChip(li, value));
    li.append(btn);

    return li;
  };

  for (const btn of list.querySelectorAll<HTMLButtonElement>("[data-column-keys-remove]")) {
    btn.addEventListener("click", () => {
      const li = btn.closest<HTMLLIElement>("li");
      const value = li?.querySelector<HTMLInputElement>(`input[name='${name}']`)?.value;
      if (li && value) removeChip(li, value);
    });
  }

  addBtn.addEventListener("click", () => {
    const { value } = select;
    if (!value) return;
    removeEmpty();
    list.append(buildChip(value));
    select.querySelector(`option[value="${CSS.escape(value)}"]`)?.remove();
    select.value = "";
  });
}

function initColumnKeysAll() {
  for (const element of document.querySelectorAll<HTMLElement>("[data-column-keys]")) {
    initColumnKeys(element);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    initRecipe();
    initColumnKeysAll();
  });
} else {
  initRecipe();
  initColumnKeysAll();
}

document.body.addEventListener("htmx:afterSwap", (event) => {
  const target = eventDetail(event)?.target;
  if (target instanceof HTMLElement && target.id === "import-review-region") {
    initRecipe();
  }
});
