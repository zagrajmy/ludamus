import { eventTimeZone, programmeDate, programmeDayStartHour } from "./schedule-now";

const COLLAPSED = "room-lanes-collapsed";

const survives = (had: boolean, live: boolean): boolean => live || !had;

type PositionedCell = {
  cell: HTMLElement;
  instantEnd: number;
  instantStart: number;
  rowEnd: number;
  rowStart: number;
};

const layoutConflict = (cells: PositionedCell[]): void => {
  const laneEnds: number[] = [];
  const assigned: { cell: HTMLElement; lane: number }[] = [];
  for (const { cell, rowEnd, rowStart } of cells) {
    const lane = laneEnds.findIndex((laneEnd) => laneEnd <= rowStart);
    const resolvedLane = lane === -1 ? laneEnds.length : lane;
    laneEnds[resolvedLane] = rowEnd;
    assigned.push({ cell, lane: resolvedLane });
  }
  for (const { cell, lane } of assigned) {
    if (cell.dataset.tileLane !== String(lane)) cell.dataset.tileLane = String(lane);
    if (cell.dataset.tileLanes !== String(laneEnds.length)) {
      releaseTiles([cell]);
      cell.dataset.tileLanes = String(laneEnds.length);
    }
    cell.style.width = `calc(100% / ${laneEnds.length})`;
    cell.style.transform = `translateX(${lane * 100}%)`;
  }
};

const layoutVisibleConflicts = (cells: HTMLElement[]): void => {
  const byColumn = new Map<number, PositionedCell[]>();
  for (const cell of cells) {
    const rowStart = Number(cell.dataset.tileRow);
    const session = cell.querySelector<HTMLElement>(".session");
    const positioned = {
      cell,
      instantEnd: Date.parse(session?.dataset.end ?? ""),
      instantStart: Date.parse(session?.dataset.start ?? ""),
      rowEnd: rowStart + Number(cell.dataset.tileSpan),
      rowStart,
    };
    const column = Number(cell.dataset.tileCol);
    byColumn.set(column, [...(byColumn.get(column) ?? []), positioned]);
  }

  for (const columnCells of byColumn.values()) {
    columnCells.sort(
      (left, right) =>
        left.instantStart - right.instantStart ||
        left.instantEnd - right.instantEnd ||
        left.rowStart - right.rowStart ||
        left.rowEnd - right.rowEnd,
    );
    let conflict: PositionedCell[] = [];
    let conflictEnd = 0;
    for (const positioned of columnCells) {
      if (conflict.length > 0 && positioned.rowStart >= conflictEnd) {
        layoutConflict(conflict);
        conflict = [];
      }
      conflict.push(positioned);
      conflictEnd = Math.max(conflictEnd, positioned.rowEnd);
    }
    if (conflict.length > 0) layoutConflict(conflict);
  }
};

const collapseEmptyTracks = (lanes: HTMLElement): string => {
  const rowCount = Number(lanes.dataset.rows);
  const roomCount = Number(lanes.dataset.rooms);
  const tileRows = new Set<number>();
  const liveRows = new Set<number>();
  const liveCols = new Set<number>();
  const visibleCells: HTMLElement[] = [];

  const dayOfRow = new Map<number, number>();
  for (const el of lanes.querySelectorAll<HTMLElement>("[data-lane-day]")) {
    dayOfRow.set(Number(el.dataset.laneRow), Number(el.dataset.laneDay));
  }
  const trackOfRow = new Map<number, string>();
  for (const el of lanes.querySelectorAll<HTMLElement>("[data-row-track]")) {
    trackOfRow.set(Number(el.dataset.laneRow), el.dataset.rowTrack ?? "0");
  }
  const foldedDays = new Set<number>();
  const seamRows = new Set<number>();
  for (const heading of lanes.querySelectorAll<HTMLElement>("[data-lane-day-heading]")) {
    if ("folded" in heading.dataset) {
      foldedDays.add(Number(heading.dataset.laneDayHeading));
    }
    if (heading.dataset.laneRow) seamRows.add(Number(heading.dataset.laneRow));
  }

  for (const cell of lanes.querySelectorAll<HTMLElement>("[data-room-lanes-cell]")) {
    const visible = cell.querySelector("[data-session-wrapper]:not([hidden])") !== null;
    const row = Number(cell.dataset.tileRow);
    const folded = foldedDays.has(dayOfRow.get(row) ?? -1);
    const hidden = !visible || folded;
    if (cell.hidden !== hidden) cell.hidden = hidden;
    for (let offset = 0; offset < Number(cell.dataset.tileSpan); offset += 1) {
      tileRows.add(row + offset);
      if (visible) liveRows.add(row + offset);
    }
    if (visible) {
      liveCols.add(Number(cell.dataset.tileCol));
      if (!folded) visibleCells.push(cell);
    }
  }
  layoutVisibleConflicts(visibleCells);

  const tileDays = new Set<number>();
  const liveDays = new Set<number>();
  for (const row of tileRows) tileDays.add(dayOfRow.get(row) ?? -1);
  for (const row of liveRows) liveDays.add(dayOfRow.get(row) ?? -1);

  const dayLives = (day: number): boolean => survives(tileDays.has(day), liveDays.has(day));
  const rowLives = (row: number): boolean => {
    if (seamRows.has(row)) return true;
    const day = dayOfRow.get(row) ?? -1;
    if (foldedDays.has(day)) return false;
    return dayLives(day) && survives(tileRows.has(row), liveRows.has(row));
  };

  for (const el of lanes.querySelectorAll<HTMLElement>("[data-lane-row]")) {
    el.classList.toggle(COLLAPSED, !rowLives(Number(el.dataset.laneRow)));
  }
  for (const el of lanes.querySelectorAll<HTMLElement>("[data-lane-col]")) {
    el.classList.toggle(COLLAPSED, !liveCols.has(Number(el.dataset.laneCol)));
  }

  const labelled = new Set<string>();
  for (const cell of lanes.querySelectorAll<HTMLElement>("[data-lane-group]")) {
    const label = cell.querySelector<HTMLElement>("[data-lane-group-label]");
    if (!label) continue;
    const group = cell.dataset.laneGroup ?? "";
    const live = liveCols.has(Number(cell.dataset.laneCol));
    label.classList.toggle("invisible", !live || labelled.has(group));
    if (live) labelled.add(group);
  }

  const columns = ["var(--axis-w)"];
  for (let col = 1; col <= roomCount; col += 1) {
    columns.push(liveCols.has(col) ? "var(--col-track)" : "0");
  }
  const template = columns.join(" ");
  for (const grid of lanes.querySelectorAll<HTMLElement>(".room-lanes-grid")) {
    grid.style.gridTemplateColumns = template;
  }
  lanes.style.setProperty("--live-rooms", String(liveCols.size));

  const body = lanes.querySelector<HTMLElement>(".room-lanes-body");
  if (body) {
    body.style.gridTemplateRows = Array.from({ length: rowCount }, (_, index) =>
      rowLives(index + 1)
        ? `var(--row-track-${trackOfRow.get(index + 1) ?? "0"}, var(--row-track))`
        : "0",
    ).join(" ");
  }
  lanes.hidden = liveCols.size === 0;
  return template;
};

const dayCell = (from: ParentNode, field: string): HTMLElement | null =>
  from.querySelector<HTMLElement>(`[data-day-${field}]`);

const mountDayMirrors = (lanes: HTMLElement, scroller: HTMLElement, signal: AbortSignal): void => {
  const overlay = scroller.parentElement?.querySelector<HTMLElement>("[data-room-lanes-overlays]");
  if (!overlay) return;

  const pairs: { mirror: HTMLElement; source: HTMLElement }[] = [];
  for (const seam of scroller.querySelectorAll<HTMLElement>(".room-lanes-day")) {
    const source = seam.querySelector<HTMLElement>("h3");
    if (!source) continue;
    const mirror = source.cloneNode(true) as HTMLElement;
    mirror.classList.add("room-lanes-day-mirror");
    mirror.setAttribute("aria-hidden", "true");
    mirror.querySelector("[data-day-fold]")?.setAttribute("tabindex", "-1");
    overlay.append(mirror);
    seam.classList.add("room-lanes-day-mirrored");
    pairs.push({ mirror, source });
  }

  const sync = (): void => {
    const overlayTop = overlay.getBoundingClientRect().top;
    const tops = pairs.map(({ source }) => source.getBoundingClientRect().top - overlayTop);
    for (const [index, { mirror, source }] of pairs.entries()) {
      mirror.style.top = `${tops[index] ?? 0}px`;
      const state = source.querySelector("[data-day-fold]")?.getAttribute("aria-expanded");
      if (state) mirror.querySelector("[data-day-fold]")?.setAttribute("aria-expanded", state);
    }
  };
  sync();

  const body = lanes.querySelector<HTMLElement>(".room-lanes-body");
  const observer = new ResizeObserver(sync);
  if (body) observer.observe(body);
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
  globalThis.addEventListener("resize", sync, { signal });
  document.addEventListener("schedule:filtered", sync, { signal });
};

const trackCurrentDay = (lanes: HTMLElement, head: HTMLElement): (() => void) | null => {
  const label = lanes.querySelector<HTMLElement>("[data-room-lanes-day-current]");
  const [dayOne, ...seams] = [...lanes.querySelectorAll<HTMLElement>("[data-day-heading]")];
  if (!label || !dayOne) return null;

  return () => {
    const edge = head.getBoundingClientRect().bottom;
    let current = dayOne;
    for (const seam of seams) {
      if (seam.getBoundingClientRect().top > edge) break;
      current = seam;
    }
    for (const field of ["name", "date"]) {
      const target = dayCell(label, field);
      const text = dayCell(current, field)?.textContent ?? "";
      if (target && target.textContent !== text) target.textContent = text;
    }
    const foldDay = current.dataset.laneDayHeading ?? "0";
    const expanded = String(!("folded" in current.dataset));
    if (label.dataset.foldDay !== foldDay) label.dataset.foldDay = foldDay;
    if (label.getAttribute("aria-expanded") !== expanded) {
      label.setAttribute("aria-expanded", expanded);
    }
  };
};

const PAN_READY = "room-lanes-pan-ready";
const PANNING = "room-lanes-panning";
const PAGE_PANNING = "room-lanes-page-panning";

const isInteractive = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest("a, button, input, select, textarea, label") !== null;

const isEditable = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(target.tagName));

const setFolded = (holder: HTMLElement, folded: boolean): void => {
  if (folded) holder.dataset.folded = "";
  else delete holder.dataset.folded;
  holder.querySelector("[data-day-fold]")?.setAttribute("aria-expanded", String(!folded));
};

const eventToday = (): string =>
  programmeDate(Date.now(), eventTimeZone(), programmeDayStartHour());

const mountDayFolds = (lanes: HTMLElement | null | undefined, signal: AbortSignal): void => {
  if (!lanes) return;
  const announce = (): void => {
    document.dispatchEvent(new CustomEvent("schedule:filtered"));
  };
  const headings = [...lanes.querySelectorAll<HTMLElement>("[data-day-heading][data-day]")];
  const today = eventToday();
  if (headings.length > 1 && headings.some((heading) => (heading.dataset.day ?? "") >= today)) {
    const past = headings.filter((heading) => (heading.dataset.day ?? "") < today);
    for (const heading of past) setFolded(heading, true);
    if (past.length > 0) announce();
  }
  lanes.addEventListener(
    "click",
    (event) => {
      const toggle =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-day-fold]")
          : null;
      if (!toggle) return;
      const holder =
        toggle.closest<HTMLElement>("[data-day-heading]") ??
        (toggle.dataset.foldDay === undefined
          ? null
          : lanes.querySelector<HTMLElement>(
              `[data-lane-day-heading="${CSS.escape(toggle.dataset.foldDay)}"]`,
            ));
      if (!holder) return;
      setFolded(holder, !("folded" in holder.dataset));
      announce();
    },
    { signal },
  );
};

const TILE_SIZE = "--tile-block-size";

const whenIdle = (run: () => void): (() => void) => {
  if ("requestIdleCallback" in globalThis) {
    const handle = requestIdleCallback(run, { timeout: 1000 });
    return () => cancelIdleCallback(handle);
  }
  const handle = setTimeout(run, 200);
  return () => clearTimeout(handle);
};

const releaseTiles = (cells: readonly HTMLElement[]): void => {
  for (const cell of cells) {
    if (cell.hasAttribute("data-tile-block-size")) {
      cell.removeAttribute("data-tile-block-size");
      cell.style.removeProperty(TILE_SIZE);
    }
  }
};

const measureTiles = (cells: readonly HTMLElement[]): void => {
  for (const cell of cells) cell.setAttribute("data-tile-measuring", "");
  const heights = cells.map((cell) => cell.firstElementChild?.getBoundingClientRect().height);
  for (const [index, cell] of cells.entries()) {
    cell.removeAttribute("data-tile-measuring");
    const height = heights[index];
    if (height !== undefined) {
      cell.style.setProperty(TILE_SIZE, `${height}px`);
      cell.setAttribute("data-tile-block-size", "");
    }
  }
};

const containRoomTiles = (lanes: HTMLElement, signal: AbortSignal) => {
  let cancel = (): void => {};
  const cells = (): HTMLElement[] => [
    ...lanes.querySelectorAll<HTMLElement>("[data-room-lanes-cell]"),
  ];
  const remeasure = (reset: boolean): void => {
    cancel();
    if (reset) releaseTiles(cells());
    cancel = whenIdle(() => {
      void document.fonts.ready.then(() => {
        if (signal.aborted) return;
        measureTiles(
          cells().filter((cell) => !cell.hidden && !cell.hasAttribute("data-tile-block-size")),
        );
      });
    });
  };
  signal.addEventListener(
    "abort",
    () => {
      cancel();
      releaseTiles(cells());
    },
    { once: true },
  );
  remeasure(true);
  globalThis.addEventListener("resize", () => remeasure(true), { signal });
  return remeasure;
};

/** Binds the grids under `root`; the returned function unbinds them and takes the mirrors away. */
export const mountRoomLanes = (root: HTMLElement): (() => void) => {
  const scrollers = [...root.querySelectorAll<HTMLElement>("[data-room-lanes-scroll]")];
  const laneListeners = new AbortController();
  const { signal } = laneListeners;
  signal.addEventListener(
    "abort",
    () => {
      document.documentElement.classList.remove(PAGE_PANNING);
    },
    { once: true },
  );

  const panes = scrollers.map((scroller) => {
    const lanes = scroller.closest<HTMLElement>(".room-lanes");
    const head = lanes?.querySelector<HTMLElement>("[data-room-lanes-head]") ?? null;
    return {
      foot: lanes?.querySelector<HTMLElement>("[data-room-lanes-foot]") ?? null,
      head,
      headGrid: head?.querySelector<HTMLElement>(".room-lanes-grid") ?? null,
      lanes,
      scroller,
    };
  });

  let spaceHeld = false;
  let hovered: HTMLElement | null = null;
  let pansLive = 0;
  const paintReady = (): void => {
    for (const { lanes, scroller } of panes) {
      scroller.classList.toggle(PAN_READY, spaceHeld && lanes !== null && lanes === hovered);
    }
  };
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.code !== "Space" || isEditable(event.target)) return;
      if (hovered || pansLive > 0) event.preventDefault();
      if (event.repeat) return;
      spaceHeld = true;
      paintReady();
    },
    { signal },
  );
  document.addEventListener(
    "keyup",
    (event) => {
      if (event.code !== "Space") return;
      spaceHeld = false;
      paintReady();
    },
    { signal },
  );
  globalThis.addEventListener(
    "blur",
    () => {
      spaceHeld = false;
      paintReady();
    },
    { signal },
  );

  for (const { foot, head, headGrid, lanes, scroller } of panes) {
    scroller.dataset.lanesBound = "";
    if (lanes) {
      let columns = collapseEmptyTracks(lanes);
      const remeasureTiles = containRoomTiles(lanes, signal);
      document.addEventListener(
        "schedule:filtered",
        () => {
          const next = collapseEmptyTracks(lanes);
          remeasureTiles(next !== columns);
          columns = next;
        },
        { signal },
      );
    }
    const trackBody = (): void => {
      if (headGrid) headGrid.style.translate = `${-scroller.scrollLeft}px`;
    };
    trackBody();

    let mirrored = Number.NaN;
    scroller.addEventListener(
      "scroll",
      () => {
        trackBody();
        if (!foot) return;
        foot.scrollLeft = scroller.scrollLeft;
        mirrored = foot.scrollLeft;
      },
      { passive: true, signal },
    );
    foot?.addEventListener(
      "scroll",
      () => {
        if (foot.scrollLeft === mirrored) return;
        scroller.scrollLeft = foot.scrollLeft;
      },
      { passive: true, signal },
    );

    const page = scroller.closest<HTMLElement>(".app-scroll");

    if (lanes) mountDayMirrors(lanes, scroller, signal);
    const syncDay = lanes && head ? trackCurrentDay(lanes, head) : null;
    if (syncDay) {
      syncDay();
      let queued = 0;
      const queueDay = (): void => {
        if (queued) return;
        queued = requestAnimationFrame(() => {
          queued = 0;
          syncDay();
        });
      };
      page?.addEventListener("scroll", queueDay, { passive: true, signal });
      globalThis.addEventListener("resize", queueDay, { signal });
      document.addEventListener("schedule:filtered", queueDay, { signal });
    }
    lanes?.addEventListener(
      "pointerenter",
      () => {
        hovered = lanes;
        paintReady();
      },
      { signal },
    );
    lanes?.addEventListener(
      "pointerleave",
      () => {
        if (hovered !== lanes) return;
        hovered = null;
        paintReady();
      },
      { signal },
    );
    let swallowClick = false;
    document.addEventListener(
      "click",
      (click) => {
        if (!swallowClick) return;
        swallowClick = false;
        click.preventDefault();
        click.stopPropagation();
      },
      { capture: true, signal },
    );
    scroller.addEventListener(
      "pointerdown",
      (event) => {
        if (event.pointerType !== "mouse" || event.button !== 0) return;
        if (!spaceHeld && isInteractive(event.target)) return;
        const from = {
          left: scroller.scrollLeft,
          top: page?.scrollTop ?? 0,
          x: event.clientX,
          y: event.clientY,
        };
        let panning = false;
        pansLive += 1;
        const drag = new AbortController();
        document.addEventListener(
          "dragstart",
          (dragEvent) => {
            dragEvent.preventDefault();
          },
          { signal: drag.signal },
        );
        const stop = (up: PointerEvent): void => {
          if (up.pointerId !== event.pointerId) return;
          pansLive -= 1;
          drag.abort();
          scroller.classList.remove(PANNING);
          document.documentElement.classList.remove(PAGE_PANNING);
          if (!panning) return;
          swallowClick = true;
          setTimeout(() => {
            swallowClick = false;
          }, 0);
        };
        document.addEventListener(
          "pointermove",
          (move) => {
            if (move.pointerId !== event.pointerId) return;
            if (move.buttons === 0) {
              stop(move);
              return;
            }
            const dx = move.clientX - from.x;
            const dy = move.clientY - from.y;
            if (!panning && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
            if (!panning) {
              panning = true;
              scroller.classList.add(PANNING);
              document.documentElement.classList.add(PAGE_PANNING);
              document.getSelection()?.removeAllRanges();
            }
            scroller.scrollLeft = from.left - dx;
            if (page) page.scrollTop = from.top - dy;
          },
          { signal: drag.signal },
        );
        document.addEventListener("pointerup", stop, { signal: drag.signal });
        document.addEventListener("pointercancel", stop, { signal: drag.signal });
      },
      { signal },
    );
    mountDayFolds(lanes, signal);
  }
  return () => {
    laneListeners.abort();
    for (const scroller of scrollers) {
      delete scroller.dataset.lanesBound;
      scroller.parentElement?.querySelectorAll(".room-lanes-day-mirror").forEach((mirror) => {
        mirror.remove();
      });
    }
    for (const seam of root.querySelectorAll(".room-lanes-day-mirrored")) {
      seam.classList.remove("room-lanes-day-mirrored");
    }
  };
};
