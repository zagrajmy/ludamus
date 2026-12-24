import { wireComboboxes } from "./combobox";
import { focusableIn, holdFocus, setModal } from "./sheet-dialog";
import { normalizeText } from "./text";
import {
  flagParam,
  hrefWithSearchParams,
  intParam,
  replaceSearchParams,
  type SearchParamCodec,
  stringListParam,
  stringParam,
} from "./url-state";
import { eventDetail, inputById, targetElement } from "./dom";

const ageParam = intParam(0, 99);

const URL_SYNC_DEBOUNCE_MS = 300;

const USABLE_PANEL_HEIGHT = 320;
const TOGGLE_CLEARANCE = 72;

const byId = <T extends HTMLElement = HTMLElement>(id: string) => {
  const el = document.querySelector<T>(`#${CSS.escape(id)}`);
  if (!el) throw new Error(`Event filters: missing #${id}`);
  return el;
};

const requireChild = <T extends HTMLElement>(parent: HTMLElement, selector: string) => {
  const el = parent.querySelector<T>(selector);
  if (!el) throw new Error(`Event filters: missing ${selector}`);
  return el;
};

const VENUE_VALUE_PREFIX = "venue:";

const isUnmodifiedLeftClick = (event: MouseEvent) =>
  !event.defaultPrevented &&
  event.button === 0 &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.shiftKey &&
  !event.altKey &&
  event.target instanceof Element;

type SpaceOrderSegment = readonly [number, string, number];

const parseSpaceOrder = (value: string) => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (segment): segment is SpaceOrderSegment =>
      Array.isArray(segment) &&
      segment.length === 3 &&
      typeof segment[0] === "number" &&
      typeof segment[1] === "string" &&
      typeof segment[2] === "number",
  );
};

const compareSpaceOrder = (left: SpaceOrderSegment[], right: SpaceOrderSegment[]) => {
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const [leftOrder, leftName, leftId] = left[index];
    const [rightOrder, rightName, rightId] = right[index];
    if (leftOrder !== rightOrder) return leftOrder - rightOrder;
    if (leftName !== rightName) return leftName < rightName ? -1 : 1;
    if (leftId !== rightId) return leftId - rightId;
  }
  return left.length - right.length;
};

const escapeRegExp = (value: string) => value.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

const selectedLabel = (select: HTMLSelectElement) =>
  select.options.item(select.selectedIndex)?.text ?? "";

const addOption = (
  select: HTMLOptGroupElement | HTMLSelectElement,
  value: string,
  label: string,
) => {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  select.append(option);
};

interface CardFilter {
  kind: "age" | "choice" | "multiple";
  chip: (value: string) => string;
  el: HTMLInputElement | HTMLSelectElement;
  matches: (card: HTMLElement, value: string) => boolean;
  param: string;
  values: () => string[];
  writeValues: (values: string[]) => void;
}

const ageFilterEntry = (
  el: HTMLInputElement,
  param: string,
  label: () => string,
  matches: CardFilter["matches"],
) => {
  const filter: CardFilter = {
    chip: () => `${label()} ${el.value}`.trim(),
    el,
    kind: "age",
    matches,
    param,
    values: () => (ageParam.parse(el.value) === null ? [] : [el.value]),
    writeValues: (values) => {
      el.value = values[0] ?? "";
    },
  };
  return filter;
};

interface FlagFilter {
  el: HTMLInputElement;
  matches: (card: HTMLElement) => boolean;
  param: string;
}

const flagFilter = (id: string, param: string, matches: FlagFilter["matches"]) => {
  const el = document.querySelector<HTMLInputElement>(`#${id}`);
  return el ? { el, matches, param } : null;
};

const selectFilter = (el: HTMLSelectElement, param: string, matches: CardFilter["matches"]) => {
  const filter: CardFilter = {
    chip: () => selectedLabel(el),
    el,
    kind: "choice",
    matches,
    param,
    values: () => (el.value ? [el.value] : []),
    writeValues: (values) => {
      el.value = values[0] ?? "";
      syncControl(el);
    },
  };
  return filter;
};

const multipleChoiceFilter = (
  el: HTMLInputElement,
  param: string,
  matches: CardFilter["matches"],
  labels: ReadonlyMap<string, string> = new Map(),
) => {
  const filter: CardFilter = {
    chip: (value) => labels.get(value) ?? value,
    el,
    kind: "multiple",
    matches,
    param,
    values: () => stringListParam.parse(el.value),
    writeValues: (values) => {
      el.value = stringListParam.serialize(values) ?? "";
      syncControl(el);
    },
  };
  return filter;
};

const dataMatch = (key: "day" | "host" | "hour") => (card: HTMLElement, value: string) =>
  card.dataset[key] === value;

const STATUS_CARD_FLAGS = new Map([
  ["my-bookmarked", "bookmarked"],
  ["my-enrolled", "userEnrolled"],
  ["my-waiting", "userWaiting"],
]);

const matchesTag = (categorySlug: string) => (card: HTMLElement, value: string) => {
  const requiredTag = escapeRegExp(value);
  const categoryPattern = new RegExp(
    `(?:^|;)${escapeRegExp(categorySlug)}:${requiredTag}(?:;|$)`,
    "i",
  );
  const simpleTagPattern = new RegExp(String.raw`\b${requiredTag}\b`, "i");
  return (
    categoryPattern.test(card.dataset.tagCategories ?? "") ||
    simpleTagPattern.test(card.dataset.tags ?? "")
  );
};

const syncControl = (el: HTMLElement, options?: [string, string][]) => {
  el.closest("[data-combobox]")?.dispatchEvent(
    new CustomEvent("combobox:sync", { detail: { options } }),
  );
};

let documentListeners = new AbortController();

const initSessionFilters = () => {
  wireComboboxes();
  documentListeners.abort();
  documentListeners = new AbortController();
  const sessionFilter = byId<HTMLInputElement>("session-filter");
  const statusFilter = byId<HTMLSelectElement>("status-filter");
  const dayFilter = byId<HTMLSelectElement>("day-filter");
  const hourFilter = byId<HTMLSelectElement>("hour-filter");
  const spaceFilter = byId<HTMLInputElement>("space-filter");
  const hostFilter = byId<HTMLInputElement>("host-filter");
  const ageFilter = byId<HTMLInputElement>("age-filter");
  const minAgeFilter = byId<HTMLSelectElement>("min-age-filter");
  const filterToggle = byId("filter-toggle");
  const filterPanel = byId("filter-panel");
  const filterChipsBar = byId("active-filter-chips");
  const filterCountBadge = byId("active-filter-count");

  const filterChipsInner = requireChild<HTMLElement>(filterChipsBar, "[data-filter-chips-inner]");

  const filterNoResults = document.getElementById("filter-no-results");
  const clearFiltersFromNoResults = document.getElementById("clear-filters-from-no-results");
  const sessionCards = document.querySelectorAll<HTMLElement>(".session");

  const tagFilters: Record<string, HTMLSelectElement> = {};
  const trackFilter = inputById("tag-filter-__track");
  const categoryFilter = inputById("tag-filter-__category");

  const cardHaystacks = new WeakMap<HTMLElement, string>();
  const haystackOf = (card: HTMLElement) => {
    let haystack = cardHaystacks.get(card);
    if (haystack === undefined) {
      const descEl = card.querySelector("[data-session-description]");
      const description = descEl ? (descEl.textContent ?? "") : "";
      const tags = (card.dataset.tags ?? "").replaceAll(",", " ");
      haystack = normalizeText(
        `${card.dataset.title ?? ""} ${card.dataset.host ?? ""} ${description} ${tags}`,
      );
      cardHaystacks.set(card, haystack);
    }
    return haystack;
  };

  const cardValues = (key: "day" | "host" | "hour", labelKey?: "dayLabel") => {
    const entries = new Map<string, string>();
    for (const card of sessionCards) {
      const value = card.dataset[key];
      if (value && !entries.has(value))
        entries.set(value, (labelKey && card.dataset[labelKey]) || value);
    }
    return entries;
  };

  const populateChoices = (
    select: HTMLSelectElement,
    groupId: string,
    entries: [string, string][],
  ) => {
    for (const [value, label] of entries) addOption(select, value, label);
    syncControl(select);
    if (entries.length > 1) document.getElementById(groupId)?.classList.remove("hidden");
  };

  const populateHosts = (entries: [string, string][]) => {
    syncControl(hostFilter, entries);
    if (entries.length > 1) {
      document.getElementById("host-filter-group")?.classList.remove("hidden");
    }
  };

  const dayChoices = [...cardValues("day", "dayLabel")].sort((a, b) => a[0].localeCompare(b[0]));
  populateChoices(dayFilter, "day-filter-group", dayChoices);
  const hourChoices = [...cardValues("hour")].sort((a, b) => a[0].localeCompare(b[0]));
  populateChoices(hourFilter, "hour-filter-group", hourChoices);
  if (dayChoices.length > 1 || hourChoices.length > 1) {
    document.getElementById("day-hour-filter-group")?.classList.remove("hidden");
  }
  populateHosts([...cardValues("host")].sort((a, b) => a[1].localeCompare(b[1])));

  const minAges = new Set<number>();
  for (const card of sessionCards) minAges.add(Number(card.dataset.minAge) || 0);
  for (const age of [...minAges].filter((age) => age > 0).sort((a, b) => a - b)) {
    addOption(minAgeFilter, String(age), `${age}+`);
  }
  syncControl(minAgeFilter);
  if (minAges.size > 1) {
    document.getElementById("min-age-filter-group")?.classList.remove("hidden");
  }

  const allRoomsLabel =
    spaceFilter.closest<HTMLElement>("[data-all-rooms-label]")?.dataset.allRoomsLabel ?? "";
  const spaceChoices: [string, string][] = [];
  const spaceMap = new Map<
    string,
    { groupKey: string; groupName: string; name: string; order: SpaceOrderSegment[] }
  >();
  for (const card of sessionCards) {
    const spaceKey = card.dataset.space;
    if (spaceKey && !spaceMap.has(spaceKey)) {
      spaceMap.set(spaceKey, {
        groupKey: card.dataset.venue ?? "",
        groupName: card.dataset.venueName ?? "",
        name: card.dataset.spaceName ?? spaceKey,
        order: parseSpaceOrder(card.dataset.spaceOrder ?? ""),
      });
    }
  }
  let currentGroupKey: string | undefined;
  for (const [key, { groupKey, groupName, name }] of [...spaceMap.entries()].sort(
    ([leftKey, left], [rightKey, right]) =>
      compareSpaceOrder(left.order, right.order) || Number(leftKey) - Number(rightKey),
  )) {
    if (!groupKey) {
      currentGroupKey = undefined;
    } else if (currentGroupKey !== groupKey) {
      currentGroupKey = groupKey;
      spaceChoices.push([`${VENUE_VALUE_PREFIX}${groupKey}`, `${groupName} — ${allRoomsLabel}`]);
    }
    spaceChoices.push([key, groupName ? `${groupName} — ${name}` : name]);
  }
  syncControl(spaceFilter, spaceChoices);
  const spaceLabels = new Map(spaceChoices);
  if (spaceMap.size > 1) {
    document.getElementById("space-filter-group")?.classList.remove("hidden");
  }

  for (const select of document.querySelectorAll<HTMLSelectElement>("select.tag-filter")) {
    const categorySlug = select.dataset.category;
    if (!categorySlug) continue;
    tagFilters[categorySlug] = select;

    const categoryTags = new Set<string>();
    for (const card of sessionCards) {
      const tagCategoriesData = card.dataset.tagCategories;
      if (!tagCategoriesData) continue;
      for (const pair of tagCategoriesData.split(";").filter((pair) => pair.trim())) {
        const [cardCategorySlug, tagName] = pair.split(":");
        if (cardCategorySlug === categorySlug && tagName) {
          categoryTags.add(tagName.trim());
        }
      }
    }

    for (const option of select.querySelectorAll("option")) {
      if (option.value && !categoryTags.has(option.value)) option.remove();
    }
  }

  const flagFilters = [
    flagFilter(
      "enrollment-filter",
      "enrollment",
      (card) => card.dataset.takesEnrollment === "true",
    ),
    flagFilter("hide-ended-filter", "hide-ended", (card) => !Object.hasOwn(card.dataset, "ended")),
  ].filter((f) => f !== null);
  const cardFilters: CardFilter[] = [
    selectFilter(statusFilter, "status", (card, value) => {
      const flag = STATUS_CARD_FLAGS.get(value);
      return flag ? card.dataset[flag] === "true" : card.dataset.status === value;
    }),
    multipleChoiceFilter(
      spaceFilter,
      "space",
      (card, value) =>
        value.startsWith(VENUE_VALUE_PREFIX)
          ? card.dataset.venue === value.slice(VENUE_VALUE_PREFIX.length)
          : card.dataset.space === value,
      spaceLabels,
    ),
    ageFilterEntry(
      ageFilter,
      "age",
      () => filterChipsBar.dataset.ageLabel ?? "",
      (card, value) => (Number(card.dataset.minAge) || 0) <= Number(value),
    ),
    selectFilter(
      minAgeFilter,
      "age-min",
      (card, value) => (Number(card.dataset.minAge) || 0) >= Number(value),
    ),
    selectFilter(dayFilter, "day", dataMatch("day")),
    selectFilter(hourFilter, "hour", dataMatch("hour")),
    ...(trackFilter ? [multipleChoiceFilter(trackFilter, "track", matchesTag("__track"))] : []),
    ...(categoryFilter
      ? [multipleChoiceFilter(categoryFilter, "category", matchesTag("__category"))]
      : []),
    ...Object.entries(tagFilters).map(([slug, select]) =>
      selectFilter(select, `tag-${slug}`, matchesTag(slug)),
    ),
    multipleChoiceFilter(hostFilter, "host", dataMatch("host")),
  ];

  interface MirrorEntry {
    applyRaw: (raw: string | null) => void;
    matchesRaw: (raw: string | null) => boolean;
    readRaw: () => string | null;
  }

  const mirrored = new Map<string, MirrorEntry>();
  const mirror = <T>(
    name: string,
    codec: SearchParamCodec<T>,
    read: () => T,
    write: (value: T) => void,
  ) => {
    mirrored.set(name, {
      applyRaw: (raw) => {
        write(codec.parse(raw));
      },
      matchesRaw: (raw) => codec.serialize(read()) === codec.serialize(codec.parse(raw)),
      readRaw: () => codec.serialize(read()),
    });
  };

  const mirrorInput = (name: string, input: HTMLInputElement) => {
    mirror(
      name,
      stringParam,
      () => input.value,
      (value) => {
        input.value = value;
      },
    );
  };
  const mirrorChoice = (name: string, select: HTMLInputElement | HTMLSelectElement) => {
    mirror(
      name,
      stringParam,
      () => select.value,
      (value) => {
        select.value = value;
        syncControl(select);
      },
    );
  };
  const mirrorAge = (name: string, input: HTMLInputElement | HTMLSelectElement) => {
    mirror(
      name,
      ageParam,
      () => ageParam.parse(input.value),
      (value) => {
        input.value = value === null ? "" : String(value);
      },
    );
  };

  mirrorInput("q", sessionFilter);
  for (const f of flagFilters) {
    mirror(
      f.param,
      flagParam,
      () => f.el.checked,
      (value) => {
        f.el.checked = value;
      },
    );
  }
  for (const f of cardFilters) {
    if (f.kind === "multiple") {
      mirror(f.param, stringListParam, f.values, f.writeValues);
    } else if (f.kind === "choice") {
      mirrorChoice(f.param, f.el);
    } else {
      mirrorAge(f.param, f.el);
    }
  }

  const mirrorState = () => new Map([...mirrored].map(([name, entry]) => [name, entry.readRaw()]));

  let urlSyncTimer: ReturnType<typeof setTimeout> | undefined;
  documentListeners.signal.addEventListener("abort", () => clearTimeout(urlSyncTimer));
  const scheduleUrlSync = () => {
    clearTimeout(urlSyncTimer);
    urlSyncTimer = setTimeout(() => {
      const state = mirrorState();
      replaceSearchParams(state);
      for (const tab of document.querySelectorAll<HTMLAnchorElement>(
        '#schedule-region a[role="tab"][href]',
      )) {
        tab.setAttribute("href", hrefWithSearchParams(tab.getAttribute("href") ?? "", state));
      }
    }, URL_SYNC_DEBOUNCE_MS);
  };

  document.body.addEventListener(
    "htmx:configRequest",
    (event) => {
      const detail = eventDetail(event);
      if (
        !(detail?.elt instanceof Element) ||
        !detail.elt.matches('#schedule-region a[role="tab"]')
      )
        return;
      detail.path = hrefWithSearchParams(detail.path, mirrorState());
    },
    { signal: documentListeners.signal },
  );

  const applyUrlState = () => {
    const params = new URLSearchParams(globalThis.location.search);
    let changed = false;
    for (const [name, entry] of mirrored) {
      const raw = params.get(name);
      if (entry.matchesRaw(raw)) {
        changed ||= raw !== null && raw !== entry.readRaw();
        continue;
      }
      const before = entry.readRaw();
      entry.applyRaw(raw);
      changed ||= entry.readRaw() !== before || raw !== entry.readRaw();
    }
    return changed;
  };

  function filterSessions() {
    const searchTokens = normalizeText(sessionFilter.value).split(/\s+/).filter(Boolean);
    const activeFlags = flagFilters.filter((f) => f.el.checked);
    const activeFilters = cardFilters.flatMap((filter) => {
      const values = filter.values();
      return values.length > 0 ? [{ filter, values }] : [];
    });

    for (const card of document.querySelectorAll<HTMLElement>(".session")) {
      let show = true;

      if (searchTokens.length > 0) {
        const haystack = haystackOf(card);
        show &&= searchTokens.every((token) => haystack.includes(token));
      }
      for (const f of activeFlags) show &&= f.matches(card);
      for (const { filter, values } of activeFilters) {
        show &&= values.some((value) => filter.matches(card, value));
      }

      const cardContainer = card.closest<HTMLElement>("[data-session-wrapper]");
      if (cardContainer) cardContainer.hidden = !show;
    }

    for (const section of document.querySelectorAll<HTMLElement>(".time-slot-section")) {
      const cardGrid = section.querySelector(".session-grid") ?? section;
      let visibleCards = cardGrid.querySelectorAll("[data-session-wrapper]:not([hidden])");
      if (visibleCards.length === 0 && section.dataset.slotHour) {
        visibleCards = document.querySelectorAll(
          `[data-session-wrapper][data-slot-hour="${CSS.escape(section.dataset.slotHour)}"]:not([hidden])`,
        );
      }
      section.hidden = visibleCards.length === 0;
    }

    for (const day of document.querySelectorAll<HTMLElement>("[data-schedule-day]")) {
      const visibleSlots = day.querySelectorAll(".time-slot-section:not([hidden])");
      day.hidden = visibleSlots.length === 0;
    }

    updateFilterUI();

    document.dispatchEvent(new CustomEvent("schedule:filtered"));
  }

  function clearAllFilters() {
    sessionFilter.value = "";
    for (const f of flagFilters) f.el.checked = false;
    for (const f of cardFilters) {
      f.writeValues([]);
    }

    for (const section of document.querySelectorAll<HTMLElement>(".time-slot-section")) {
      section.hidden = false;
    }
    for (const day of document.querySelectorAll<HTMLElement>("[data-schedule-day]")) {
      day.hidden = false;
    }
    for (const cardContainer of document.querySelectorAll<HTMLElement>("[data-session-wrapper]")) {
      cardContainer.hidden = false;
    }

    filterSessions();
  }

  interface FilterChip {
    clear: () => void;
    label: string;
  }

  function updateFilterUI() {
    const chips: FilterChip[] = [];
    for (const f of flagFilters) {
      if (!f.el.checked) continue;
      chips.push({
        clear: () => {
          f.el.checked = false;
          filterSessions();
        },
        label: f.el.labels?.[0]?.textContent?.trim() ?? "",
      });
    }
    for (const f of cardFilters) {
      for (const value of f.values()) {
        chips.push({
          clear: () => {
            f.writeValues(f.values().filter((candidate) => candidate !== value));
            filterSessions();
          },
          label: f.chip(value),
        });
      }
    }

    if (chips.length > 0) {
      filterCountBadge.textContent = String(chips.length);
      filterCountBadge.classList.add("is-visible");
    } else {
      filterCountBadge.classList.remove("is-visible");
    }

    filterChipsInner.innerHTML = "";
    if (chips.length > 0) {
      filterChipsBar.classList.add("has-chips");
      for (const chip of chips) {
        const el = document.createElement("span");
        el.className = "filter-chip";
        el.textContent = chip.label;
        const btn = document.createElement("button");
        const removeLabel = filterChipsBar.dataset.removeFilterLabel;
        if (removeLabel) btn.setAttribute("aria-label", `${removeLabel}: ${chip.label}`);
        btn.textContent = "×";
        btn.addEventListener("click", chip.clear);
        el.append(btn);
        filterChipsInner.append(el);
      }
      const clearBtn = document.createElement("button");
      clearBtn.className = "filter-chips-clear";
      clearBtn.textContent = filterChipsBar.dataset.clearAllLabel ?? "";
      clearBtn.addEventListener("click", clearAllFilters);
      filterChipsInner.append(clearBtn);
    } else {
      filterChipsBar.classList.remove("has-chips");
    }

    scheduleUrlSync();

    const visibleCards = document.querySelectorAll("[data-session-wrapper]:not([hidden])");
    const anyFilterActive = chips.length > 0 || sessionFilter.value.trim() !== "";
    if (filterNoResults) {
      filterNoResults.hidden = !(
        anyFilterActive &&
        visibleCards.length === 0 &&
        sessionCards.length > 0
      );
    }
  }

  sessionFilter.addEventListener("input", filterSessions);
  for (const f of flagFilters) f.el.addEventListener("change", filterSessions);
  document.addEventListener("schedule:ended", filterSessions, {
    signal: documentListeners.signal,
  });
  document.addEventListener(
    "click",
    (event) => {
      if (!isUnmodifiedLeftClick(event)) return;
      const link = targetElement(event)?.closest<HTMLAnchorElement>("a[href]");
      if (!link) return;
      const hrefUrl = new URL(link.href);
      if (hrefUrl.origin !== globalThis.location.origin) return;
      if (hrefUrl.pathname !== globalThis.location.pathname) return;
      const names = [...hrefUrl.searchParams.keys()];
      if (names.length === 0 || names.some((name) => !mirrored.has(name))) return;
      event.preventDefault();
      for (const name of names) {
        const entry = mirrored.get(name);
        if (!entry) continue;
        entry.applyRaw(hrefUrl.searchParams.get(name));
      }
      link.closest("dialog")?.querySelector<HTMLElement>("[data-modal-close]")?.click();
      filterSessions();
      const scrollId = hrefUrl.hash.slice(1);
      if (scrollId) document.getElementById(scrollId)?.scrollIntoView();
    },
    { signal: documentListeners.signal },
  );
  for (const f of cardFilters) {
    f.el.addEventListener(f.kind === "age" ? "input" : "change", filterSessions);
  }

  const sheetWidth = globalThis.matchMedia("(max-width: 30rem)");

  const isPanelOpen = () => filterPanel.classList.contains("is-open");

  const syncDialogSemantics = () => {
    const modal = sheetWidth.matches && isPanelOpen();
    setModal(filterPanel, modal);
    if (modal) filterPanel.setAttribute("aria-labelledby", "filter-sheet-title");
    else filterPanel.removeAttribute("aria-labelledby");
  };

  holdFocus(filterPanel);

  sheetWidth.addEventListener("change", syncDialogSemantics, {
    signal: documentListeners.signal,
  });

  const roomBelowToggle = () => {
    const viewport = globalThis.visualViewport;
    const bottom = viewport ? viewport.offsetTop + viewport.height : globalThis.innerHeight;
    return Math.max(0, bottom - filterToggle.getBoundingClientRect().bottom - 4 - 16);
  };

  const sizePanelToViewport = () => {
    if (sheetWidth.matches || !isPanelOpen()) return;
    filterPanel.style.setProperty("--filter-panel-room", `${roomBelowToggle()}px`);
  };

  const makeRoomForPanel = () => {
    if (sheetWidth.matches) return;
    const wanted = filterPanel.scrollHeight;
    const room = roomBelowToggle();
    if (room >= Math.min(wanted, USABLE_PANEL_HEIGHT)) return;
    const above = filterToggle.getBoundingClientRect().top - TOGGLE_CLEARANCE;
    document
      .querySelector("#app-scroll")
      ?.scrollBy({ behavior: "instant", top: Math.max(0, Math.min(wanted - room, above)) });
  };

  let panelResizeQueued = false;
  const schedulePanelSizing = () => {
    if (!isPanelOpen() || panelResizeQueued) return;
    panelResizeQueued = true;
    requestAnimationFrame(() => {
      panelResizeQueued = false;
      if (filterPanel.isConnected) sizePanelToViewport();
    });
  };
  for (const event of ["resize", "scroll"]) {
    globalThis.addEventListener(event, schedulePanelSizing, {
      capture: true,
      passive: true,
      signal: documentListeners.signal,
    });
    globalThis.visualViewport?.addEventListener(event, schedulePanelSizing, {
      passive: true,
      signal: documentListeners.signal,
    });
  }

  const openPanel = () => {
    filterPanel.classList.add("is-open");
    makeRoomForPanel();
    sizePanelToViewport();
    filterToggle.setAttribute("aria-expanded", "true");
    syncDialogSemantics();
    if (sheetWidth.matches) focusableIn(filterPanel).at(0)?.focus();
  };

  const closePanel = () => {
    filterPanel.classList.remove("is-open");
    filterToggle.setAttribute("aria-expanded", "false");
    syncDialogSemantics();
  };

  document.addEventListener("session:bookmark-changed", filterSessions, {
    signal: documentListeners.signal,
  });

  filterToggle.addEventListener("click", () => {
    if (isPanelOpen()) closePanel();
    else openPanel();
  });

  document.querySelector("#filter-close")?.addEventListener("click", () => {
    closePanel();
    filterToggle.focus();
  });
  document.querySelector("#filter-apply")?.addEventListener("click", () => {
    closePanel();
    filterToggle.focus();
  });
  document.querySelector("[data-filter-backdrop]")?.addEventListener("click", () => {
    closePanel();
    filterToggle.focus();
  });
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.defaultPrevented) return;
      if (e.key !== "Escape" || !filterPanel.classList.contains("is-open")) return;
      closePanel();
      filterToggle.focus();
    },
    { signal: documentListeners.signal },
  );

  const filtersWrapper = filterToggle.closest<HTMLElement>(".filters-popover-wrapper");
  if (filtersWrapper) {
    const closeWhenOutside = (target: EventTarget | null) => {
      if (
        filterPanel.classList.contains("is-open") &&
        target instanceof Node &&
        !filtersWrapper.contains(target)
      ) {
        closePanel();
      }
    };
    document.addEventListener("click", (e) => closeWhenOutside(e.target), {
      signal: documentListeners.signal,
    });
    document.addEventListener("focusin", (e) => closeWhenOutside(e.target), {
      signal: documentListeners.signal,
    });
  }

  if (clearFiltersFromNoResults) {
    clearFiltersFromNoResults.addEventListener("click", clearAllFilters);
  }

  globalThis.addEventListener(
    "popstate",
    () => {
      if (applyUrlState()) filterSessions();
    },
    { signal: documentListeners.signal },
  );

  document.body.addEventListener("htmx:afterSettle", filterSessions, {
    signal: documentListeners.signal,
  });

  const typedEarly = sessionFilter.value;
  applyUrlState();
  if (typedEarly !== "" && sessionFilter.value === "") sessionFilter.value = typedEarly;
  filterSessions();
};

const bootSessionFilters = () => {
  const searchBox = document.getElementById("session-filter");
  if (!searchBox) {
    documentListeners.abort();
    return;
  }
  if ("filtersBound" in searchBox.dataset) return;
  searchBox.dataset.filtersBound = "";
  initSessionFilters();
};

bootSessionFilters();
document.body.addEventListener("htmx:afterSettle", bootSessionFilters);
