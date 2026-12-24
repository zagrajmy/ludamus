import { normalizeText } from "./text";

const DEBOUNCE_MS = 300;

const wire = (root: HTMLElement) => {
  const search = root.querySelector<HTMLInputElement>("[data-multiselect-search] input");
  const list = root.querySelector<HTMLElement>("[data-multiselect-options]");
  const empty = root.querySelector<HTMLElement>("[data-multiselect-empty]");
  if (!search || !list || !empty) return;

  const url = list.dataset.multiselectUrl;
  const searchFirst = Object.hasOwn(root.dataset, "multiselectSearchFirst");

  const filterInPlace = () => {
    const query = normalizeText(search.value.trim());
    let matches = 0;
    for (const row of list.querySelectorAll<HTMLElement>("[data-search]")) {
      const matched = query
        ? normalizeText(row.dataset.search ?? "").includes(query)
        : !searchFirst;
      if (matched) matches++;
      row.hidden = !matched && !row.querySelector("input")?.checked;
    }
    empty.hidden = matches > 0 || (searchFirst && !query);
  };

  const fetchOptions = () => {
    const params = new URLSearchParams({ q: search.value.trim() });
    for (const box of list.querySelectorAll<HTMLInputElement>("input:checked")) {
      params.append(box.name, box.value);
    }
    htmx.ajax("GET", `${url}?${params}`, { swap: "innerHTML", target: `#${list.id}` });
  };

  if (url === undefined) {
    search.addEventListener("input", filterInPlace);
    list.addEventListener("change", filterInPlace);
    filterInPlace();
    return;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  search.addEventListener("input", () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(fetchOptions, DEBOUNCE_MS);
  });
};

for (const root of document.querySelectorAll<HTMLElement>("[data-multiselect-filter]")) {
  wire(root);
}
