import { normalizeText } from "./text";
import { targetsInside } from "./dom";

const OPTION_TEMPLATE = "[data-combobox-option]";

const visibleBand = () => {
  const viewport = globalThis.visualViewport;
  return viewport
    ? { bottom: viewport.offsetTop + viewport.height, top: viewport.offsetTop }
    : { bottom: globalThis.innerHeight, top: 0 };
};

const focusCostsScreen = () => globalThis.matchMedia?.("(pointer: coarse)").matches === true;

let announcer: HTMLElement | undefined;
const ANNOUNCEMENT_LIFETIME_MS = 7000;

const announce = (message: string) => {
  if (!announcer) {
    announcer = document.createElement("div");
    announcer.className = "sr-only";
    announcer.setAttribute("role", "log");
    announcer.setAttribute("aria-live", "polite");
    announcer.setAttribute("aria-relevant", "additions");
    document.body.prepend(announcer);
  }
  const line = document.createElement("div");
  line.textContent = message;
  announcer.append(line);
  setTimeout(() => line.remove(), ANNOUNCEMENT_LIFETIME_MS);
};

const optionUnder = (target: EventTarget | null) =>
  target instanceof Element ? target.closest("[role='option']") : null;

const requireEl = <T extends HTMLElement>(root: HTMLElement, selector: string) => {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`Combobox: missing ${selector}`);
  return el;
};

interface Row {
  label: string;
  search: string;
  value: string;
}

const toRow = (label: string, value: string) => ({
  label,
  search: normalizeText(label),
  value,
});

interface Option {
  disabled: boolean;
  label: string;
  value: string;
}

const parseSource = (source: HTMLElement) => {
  const payload: { disabled: boolean; rows: [string, string][]; selected: Option[] } = JSON.parse(
    source.textContent ?? "",
  );
  return {
    ...payload,
    rows: payload.rows.map(([value, label]) => toRow(label, value)),
  };
};

const optionsFrom = (event: Event) => {
  const supplied: unknown = event instanceof CustomEvent ? event.detail?.options : undefined;
  if (!Array.isArray(supplied)) return;
  return supplied.map(([value, label]: [string, string]) => toRow(label, value));
};

const upgrade = (root: HTMLElement) => {
  const source = requireEl(root, 'script[type="application/json"]');
  const value = requireEl<HTMLInputElement>(root, "[data-combobox-value]");
  const parsed = parseSource(source);
  const multiple = "comboboxMultiple" in root.dataset;
  if (parsed.disabled) return;
  root.querySelector("noscript")?.remove();
  const name = value.dataset.comboboxName ?? "";
  value.name = multiple ? "" : name;
  const shell = requireEl(root, "[data-combobox-shell]");
  const input = requireEl<HTMLInputElement>(root, "[data-combobox-input]");
  const toggle = requireEl(root, "[data-combobox-toggle]");
  const popup = requireEl(root, "[data-combobox-popup]");
  const scroller = requireEl(root, "[data-combobox-scroller]");
  const listbox = requireEl(root, "[data-combobox-listbox]");
  const empty = requireEl(root, "[data-combobox-empty]");
  const optionTemplate = requireEl<HTMLTemplateElement>(root, OPTION_TEMPLATE);

  let rows: Row[] = [];
  let options = new Map<string, Option>();
  let shown: Row[] = [];
  let activeIndex = -1;

  const selectedValues = () => {
    if (!multiple) return [value.value];
    const selected: unknown = JSON.parse(value.value || "[]");
    return Array.isArray(selected)
      ? [...new Set(selected.filter((item): item is string => typeof item === "string"))]
      : [];
  };

  const submittedValues = document.createElement("span");
  if (multiple && name) root.append(submittedValues);
  const writeSelectedValues = (values: string[]) => {
    value.value = multiple ? (values.length > 0 ? JSON.stringify(values) : "") : (values[0] ?? "");
    value.disabled = !multiple && options.get(value.value)?.disabled === true;
    if (multiple && name) {
      submittedValues.replaceChildren(
        ...values.flatMap((selected) => {
          if (options.get(selected)?.disabled) return [];
          const field = document.createElement("input");
          field.type = "hidden";
          field.name = name;
          field.value = selected;
          return [field];
        }),
      );
    }
  };

  const OVERSCAN = 4;
  const VISIBLE_ROWS = 6;
  const MAX_WINDOW_ROWS = 24;
  const ASSUMED_ROW_HEIGHT = 36;
  let pool: HTMLElement[] = [];
  let windowStart = 0;
  let rowHeight = 0;

  const popoverCapable = Object.hasOwn(HTMLElement.prototype, "showPopover");
  const anchorName = `--combobox-${input.id}`;
  let anchored = CSS.supports("anchor-name", "--a") && CSS.supports("top", "anchor(bottom)");
  if (anchored) {
    input.style.setProperty("anchor-name", anchorName);
    popup.style.setProperty("position-anchor", anchorName);
    popup.dataset.comboboxAnchored = "";
  }

  const stillGlued = () => {
    const field = input.getBoundingClientRect();
    const list = popup.getBoundingClientRect();
    const below = Math.abs(list.top - field.bottom);
    const above = Math.abs(list.bottom - field.top);
    return Math.min(below, above) <= GAP * 4;
  };
  const demote = () => {
    anchored = false;
    delete popup.dataset.comboboxAnchored;
    input.style.removeProperty("anchor-name");
    popup.style.removeProperty("position-anchor");
  };

  const GAP = 4;
  const MIN_ROOM = 120;

  const capToVisibleRoom = () => {
    const viewport = globalThis.visualViewport;
    if (!viewport || !isOpen()) return;
    const rect = input.getBoundingClientRect();
    const below = viewport.offsetTop + viewport.height - rect.bottom - GAP;
    const above = rect.top - viewport.offsetTop - GAP;
    popup.style.setProperty("--combobox-room", `${Math.max(below, above, MIN_ROOM)}px`);
  };

  const place = () => {
    if (anchored) {
      if (stillGlued()) {
        capToVisibleRoom();
        return;
      }
      demote();
    }
    const rect = input.getBoundingClientRect();
    const band = visibleBand();

    popup.style.margin = "0";
    popup.style.position = "fixed";
    popup.style.left = `${rect.left}px`;
    popup.style.width = `${rect.width}px`;
    popup.style.top = `${rect.bottom + GAP}px`;

    const chrome = popup.getBoundingClientRect().height - scroller.getBoundingClientRect().height;
    const listCap = VISIBLE_ROWS * (rowHeight || ASSUMED_ROW_HEIGHT);
    const wanted =
      chrome + Math.min(shown.length, VISIBLE_ROWS) * (rowHeight || ASSUMED_ROW_HEIGHT);

    const below = band.bottom - rect.bottom - GAP;
    const above = rect.top - band.top - GAP;
    const flipped = wanted > below && above > below;
    const room = Math.max(flipped ? above : below, MIN_ROOM);

    scroller.style.maxHeight = `${Math.max(Math.min(room - chrome, listCap), 0)}px`;
    const settled = Math.min(wanted, room);
    const top = flipped ? rect.top - settled - GAP : rect.bottom + GAP;
    const lowest = Math.max(band.top, band.bottom - settled);
    popup.style.top = `${Math.min(Math.max(top, band.top), lowest)}px`;
  };

  let placeQueued = false;
  const schedulePlace = () => {
    if (placeQueued) return;
    placeQueued = true;
    requestAnimationFrame(() => {
      placeQueued = false;
      if (isOpen()) place();
    });
  };

  const isOpen = () => input.getAttribute("aria-expanded") === "true";
  const selectedLabel = () =>
    selectedValues()
      .map((selected) => options.get(selected)?.label ?? "")
      .filter(Boolean)
      .join(", ");

  const syncOptions = (supplied: Row[]) => {
    listbox.replaceChildren();
    pool = [];
    windowStart = 0;
    rows = [...parsed.rows, ...supplied];
    options = new Map(parsed.selected.map((option) => [option.value, option]));
    for (const row of rows) options.set(row.value, { ...row, disabled: false });
  };

  const growPool = () => {
    const el = optionTemplate.content.firstElementChild?.cloneNode(true);
    if (!(el instanceof HTMLElement)) return;
    listbox.append(el);
    pool.push(el);
    return el;
  };

  const rowAt = (el: Element | null) => {
    const index = Number(el instanceof HTMLElement ? el.dataset.index : Number.NaN);
    return Number.isInteger(index) ? shown[index] : undefined;
  };

  const renderWindow = () => {
    const height = rowHeight || ASSUMED_ROW_HEIGHT;
    const viewport = scroller.clientHeight || height * (OVERSCAN * 2);
    const count = Math.min(
      shown.length,
      Math.ceil(viewport / height) + OVERSCAN * 2,
      MAX_WINDOW_ROWS,
    );
    let start = Math.max(0, Math.floor(scroller.scrollTop / height) - OVERSCAN);
    start = Math.min(start, Math.max(0, shown.length - count));
    if (activeIndex !== -1) {
      start = Math.max(0, Math.min(start, activeIndex));
      start = Math.max(start, Math.min(activeIndex - count + 1, shown.length - count));
      start = Math.max(0, start);
    }
    windowStart = start;

    const selected = new Set(selectedValues());
    for (let offset = 0; offset < count; offset++) {
      const el = pool[offset] ?? growPool();
      const row = shown[start + offset];
      if (!el || !row) continue;
      const index = start + offset;
      el.hidden = false;
      el.id = `${value.id}-option-${index}`;
      el.dataset.index = String(index);
      el.setAttribute("aria-setsize", String(shown.length));
      el.setAttribute("aria-posinset", String(index + 1));
      const chosen = multiple ? selected.has(row.value) : row.value === value.value;
      el.setAttribute("aria-selected", String(multiple ? chosen : index === activeIndex));
      el.toggleAttribute("data-active", index === activeIndex);
      el.toggleAttribute("data-chosen", chosen);
      const labelEl = el.querySelector("[data-combobox-option-label]");
      if (labelEl && labelEl.textContent !== row.label) labelEl.textContent = row.label;
    }
    for (let offset = count; offset < pool.length; offset++) {
      const el = pool[offset];
      if (!el) continue;
      el.hidden = true;
      el.removeAttribute("id");
      delete el.dataset.index;
    }

    listbox.style.paddingTop = `${start * height}px`;
    listbox.style.paddingBottom = `${Math.max(0, shown.length - start - count) * height}px`;

    if (!rowHeight && pool[0] && !pool[0].hidden) {
      const measured = pool[0].getBoundingClientRect().height;
      if (measured > 0 && measured !== height) {
        rowHeight = measured;
        renderWindow();
      }
    }
  };

  const elementFor = (index: number) => pool[index - windowStart];

  const scrollActiveIntoView = () => {
    const height = rowHeight || ASSUMED_ROW_HEIGHT;
    const top = activeIndex * height;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (top + height > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTop = top + height - scroller.clientHeight;
    }
  };

  const setActive = (index: number) => {
    activeIndex = index;
    if (!shown[index]) {
      activeIndex = -1;
      renderWindow();
      input.removeAttribute("aria-activedescendant");
      return;
    }
    scrollActiveIntoView();
    renderWindow();
    const el = elementFor(index);
    if (el) input.setAttribute("aria-activedescendant", el.id);
  };

  const resultsLabel = shell.dataset.resultsLabel ?? "";
  const emptyText = empty.textContent?.trim() ?? "";
  const ANNOUNCE_DEBOUNCE_MS = 1000;
  let announceTimer: ReturnType<typeof setTimeout> | undefined;
  const announceResults = () => {
    clearTimeout(announceTimer);
    announceTimer = setTimeout(() => {
      if (document.activeElement !== input || !isOpen()) return;
      announce(shown.length === 0 ? emptyText : `${resultsLabel}: ${shown.length}`);
    }, ANNOUNCE_DEBOUNCE_MS);
  };

  const applyFilter = (query: string) => {
    const needle = normalizeText(query.trim());
    shown = needle ? rows.filter((row) => row.search.includes(needle)) : [...rows];
    empty.hidden = shown.length > 0;
    scroller.scrollTop = 0;
    renderWindow();
    if (isOpen()) place();
  };

  const setOpen = (open: boolean) => {
    input.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-expanded", String(open));
    for (const el of [input, toggle]) {
      if (open) el.setAttribute("aria-controls", listbox.id);
      else el.removeAttribute("aria-controls");
    }
    if (popoverCapable) {
      if (open) {
        if (!popup.matches(":popover-open")) {
          popup.showPopover();
        }
        place();
      } else if (popup.matches(":popover-open")) {
        popup.hidePopover();
      }
    } else {
      popup.hidden = !open;
    }
    if (!open) setActive(-1);
  };

  const open = (activate: "first" | "last" | "none" | "selected" = "none") => {
    applyFilter(input.value === selectedLabel() ? "" : input.value);
    setOpen(true);
    if (activate === "none") return;
    if (activate === "first") setActive(0);
    else if (activate === "last") setActive(shown.length - 1);
    else setActive(shown.findIndex((row) => selectedValues().includes(row.value)));
  };

  const commit = (row?: Row) => {
    if (row && multiple) {
      const selected = selectedValues();
      writeSelectedValues(
        selected.includes(row.value)
          ? selected.filter((candidate) => candidate !== row.value)
          : [...selected, row.value],
      );
      input.value = selectedLabel();
      input.select();
      applyFilter("");
      setActive(shown.findIndex((candidate) => candidate.value === row.value));
      value.dispatchEvent(new Event("change", { bubbles: true }));
      return;
    }
    if (row) writeSelectedValues([row.value]);
    close();
    if (row) value.dispatchEvent(new Event("change", { bubbles: true }));
  };

  const close = () => {
    input.value = selectedLabel();
    setOpen(false);
  };

  const releaseIfKeyboardIsInTheWay = () => {
    if (focusCostsScreen()) input.blur();
  };

  const move = (delta: number) => {
    if (!isOpen()) {
      open(delta > 0 ? "first" : "last");
      return;
    }
    if (shown.length === 0) return;
    if (activeIndex === -1) {
      setActive(delta > 0 ? 0 : shown.length - 1);
      return;
    }
    setActive((activeIndex + delta + shown.length) % shown.length);
  };

  input.addEventListener("input", () => {
    applyFilter(input.value);
    setOpen(true);
    setActive(-1);
    announceResults();
  });

  input.addEventListener("keydown", (event: KeyboardEvent) => {
    switch (event.key) {
      case "ArrowDown": {
        if (event.altKey) {
          if (!isOpen()) open();
        } else {
          move(1);
        }
        event.preventDefault();
        break;
      }
      case "ArrowLeft":
      case "ArrowRight": {
        setActive(-1);
        break;
      }
      case "ArrowUp": {
        if (event.altKey) {
          if (isOpen()) {
            if (multiple) close();
            else commit(shown[activeIndex]);
          }
        } else {
          move(-1);
        }
        event.preventDefault();
        break;
      }
      case "Enter": {
        if (!isOpen()) return;
        event.preventDefault();
        if (activeIndex !== -1) commit(shown[activeIndex]);
        else if (shown.length === 1) commit(shown[0]);
        else commit();
        releaseIfKeyboardIsInTheWay();
        break;
      }
      case "Escape": {
        if (!isOpen()) return;
        close();
        event.preventDefault();
        break;
      }
      case "Tab": {
        if (multiple) {
          close();
          break;
        }
        if (isOpen()) {
          if (activeIndex !== -1) commit(shown[activeIndex]);
          else if (shown.length === 1) commit(shown[0]);
        }
        break;
      }
      default: {
        break;
      }
    }
  });

  input.addEventListener("blur", close);

  input.addEventListener("click", () => {
    if (isOpen()) return;
    open("selected");
    input.select();
  });

  toggle.addEventListener("pointerdown", (event) => {
    event.preventDefault();
  });

  toggle.addEventListener("click", () => {
    if (isOpen()) {
      close();
    } else {
      open("selected");
    }
    input.focus();
    input.select();
  });

  const TAP_SLOP_PX = 10;
  let pressed: { pointerId: number; value: string; x: number; y: number } | undefined;

  listbox.addEventListener("pointerdown", (event: PointerEvent) => {
    event.preventDefault();
    const row = rowAt(optionUnder(event.target));
    pressed = row
      ? { pointerId: event.pointerId, value: row.value, x: event.clientX, y: event.clientY }
      : undefined;
  });

  listbox.addEventListener("pointercancel", (event: PointerEvent) => {
    if (pressed?.pointerId === event.pointerId) pressed = undefined;
  });

  listbox.addEventListener("pointerup", (event: PointerEvent) => {
    const landing = pressed;
    if (landing?.pointerId !== event.pointerId) return;
    pressed = undefined;
    const row = rowAt(optionUnder(event.target));
    const travelled = Math.hypot(event.clientX - landing.x, event.clientY - landing.y);
    if (!row || row.value !== landing.value || travelled > TAP_SLOP_PX) return;
    commit(row);
    releaseIfKeyboardIsInTheWay();
  });

  listbox.addEventListener("pointermove", (event: PointerEvent) => {
    const el = optionUnder(event.target);
    const index = Number(el instanceof HTMLElement ? el.dataset.index : Number.NaN);
    if (Number.isInteger(index) && index !== activeIndex) setActive(index);
  });

  const detached = new AbortController();
  const whileAttached =
    <E extends Event>(handler: (event: E) => void) =>
    (event: E) => {
      if (root.isConnected) handler(event);
      else detached.abort();
    };

  document.addEventListener(
    "click",
    whileAttached((event: MouseEvent) => {
      if (isOpen() && !targetsInside(event, root)) close();
    }),
    { signal: detached.signal },
  );

  const label = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(value.id)}"]`);
  if (label) {
    label.htmlFor = input.id;
    label.id ||= `${value.id}-label`;
    listbox.setAttribute("aria-labelledby", label.id);
  }

  root.addEventListener("combobox:sync", (event: Event) => {
    const supplied = optionsFrom(event);
    if (supplied) syncOptions(supplied);
    writeSelectedValues(selectedValues().filter((selected) => options.has(selected)));
    input.value = selectedLabel();
    if (isOpen()) {
      applyFilter("");
      setActive(-1);
    }
  });

  scroller.addEventListener("scroll", () => renderWindow(), { passive: true });

  for (const event of ["resize", "scroll"]) {
    globalThis.addEventListener(event, whileAttached(schedulePlace), {
      capture: true,
      passive: true,
      signal: detached.signal,
    });
    globalThis.visualViewport?.addEventListener(event, whileAttached(schedulePlace), {
      passive: true,
      signal: detached.signal,
    });
  }

  syncOptions([]);
  writeSelectedValues(
    value.value ? selectedValues() : parsed.selected.map((option) => option.value),
  );
  input.value = selectedLabel();
  shell.hidden = false;
  if (popoverCapable) popup.hidden = false;
};

const wire = () => {
  for (const root of document.querySelectorAll<HTMLElement>("[data-combobox]")) {
    if ("comboboxBound" in root.dataset) continue;
    root.dataset.comboboxBound = "";
    upgrade(root);
  }
};

wire();
document.body.addEventListener("htmx:afterSwap", wire);

export { wire as wireComboboxes };
