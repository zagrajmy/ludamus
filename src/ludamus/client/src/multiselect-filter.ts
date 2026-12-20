// Search behaviour for [data-multiselect-filter], in two modes.
//
// Default: every option is already in the DOM, so typing hides non-matching
// rows without a round trip. Ticked rows stay visible whatever the query --
// otherwise a search would hide part of what Apply is about to submit.
//
// With data-multiselect-url the option rows are fetched instead, for a list
// too long, too private, or too wide to ship whole. The request carries the
// ticked values so the server can keep them in the response; without that a
// second search would drop the first search's picks on the floor. Failures
// surface through the global htmx:responseError handler in flash.ts.

import { normalizeText } from "./text";

const DEBOUNCE_MS = 300;

const wire = (root: HTMLElement): void => {
  const search = root.querySelector<HTMLInputElement>("[data-multiselect-search] input");
  const list = root.querySelector<HTMLElement>("[data-multiselect-options]");
  const empty = root.querySelector<HTMLElement>("[data-multiselect-empty]");
  if (!search || !list || !empty) return;

  const url = list.dataset.multiselectUrl;
  // Search-first: an empty query shows only the ticked rows, for a list too
  // long to show whole (a proposal's facilitators), and says nothing about
  // matches until something was typed.
  const searchFirst = Object.hasOwn(root.dataset, "multiselectSearchFirst");

  const filterInPlace = (): void => {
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

  const fetchOptions = (): void => {
    const params = new URLSearchParams({ q: search.value.trim() });
    for (const box of list.querySelectorAll<HTMLInputElement>("input:checked")) {
      params.append(box.name, box.value);
    }
    htmx.ajax("GET", `${url}?${params}`, { swap: "innerHTML", target: `#${list.id}` });
  };

  if (url === undefined) {
    search.addEventListener("input", filterInPlace);
    list.addEventListener("change", filterInPlace);
    // NOTE: this module loads deferred, so a query typed (or restored by the
    // browser) before wiring fired no handled input event. Apply it now, or
    // search-first rows stay hidden until the next keystroke.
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
