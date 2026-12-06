import { constVoid } from "effect/Function";

import { containRoomTiles, watchTileWidths } from "./room-tile-containment.js";

const COLLAPSED = "room-lanes-collapsed";

const PAN_READY = "room-lanes-pan-ready";

const PANNING = "room-lanes-panning";

const PAGE_PANNING = "room-lanes-page-panning";

type PositionedCell = Readonly<{
  cell: HTMLElement;
  instantEnd: number;
  instantStart: number;
  rowEnd: number;
  rowStart: number;
}>;

const survives = (had: boolean, live: boolean) => live || !had;

const layoutConflict = (cells: readonly PositionedCell[]) => {
  const laneEnds: number[] = [];

  const assigned = cells.map(({ cell, rowEnd, rowStart }) => {
    const free = laneEnds.findIndex((laneEnd) => laneEnd <= rowStart);
    const lane = free === -1 ? laneEnds.length : free;
    laneEnds[lane] = rowEnd;

    return { cell, lane };
  });

  for (const { cell, lane } of assigned) {
    cell.dataset.tileLane = String(lane);
    cell.dataset.tileLanes = String(laneEnds.length);
    cell.style.width = `calc(100% / ${laneEnds.length})`;
    cell.style.transform = `translateX(${lane * 100}%)`;
  }
};

const layoutVisibleConflicts = (cells: readonly HTMLElement[]) => {
  const byColumn = new Map<number, PositionedCell[]>();

  for (const cell of cells) {
    const rowStart = Number(cell.dataset.tileRow);
    const session = cell.querySelector<HTMLElement>(".session");
    const column = Number(cell.dataset.tileCol);

    byColumn.set(column, [
      ...(byColumn.get(column) ?? []),
      {
        cell,
        instantEnd: Date.parse(session?.dataset.end ?? ""),
        instantStart: Date.parse(session?.dataset.start ?? ""),
        rowEnd: rowStart + Number(cell.dataset.tileSpan),
        rowStart,
      },
    ]);
  }

  for (const columnCells of byColumn.values()) {
    const ordered = columnCells.toSorted(
      (left, right) =>
        left.instantStart - right.instantStart ||
        left.instantEnd - right.instantEnd ||
        left.rowStart - right.rowStart ||
        left.rowEnd - right.rowEnd
    );

    let conflict: PositionedCell[] = [];
    let conflictEnd = 0;

    for (const positioned of ordered) {
      if (conflict.length > 0 && positioned.rowStart >= conflictEnd) {
        layoutConflict(conflict);
        conflict = [];
      }

      conflict.push(positioned);
      conflictEnd = Math.max(conflictEnd, positioned.rowEnd);
    }

    if (conflict.length > 0) {
      layoutConflict(conflict);
    }
  }
};

const numbered = (
  lanes: HTMLElement,
  selector: string,
  read: (element: HTMLElement) => string | undefined
) => {
  const entries = new Map<number, string>();

  for (const element of lanes.querySelectorAll<HTMLElement>(selector)) {
    entries.set(Number(element.dataset.laneRow), read(element) ?? "");
  }

  return entries;
};

const scanCells = (
  options: Readonly<{
    dayOfRow: ReadonlyMap<number, number>;
    foldedDays: ReadonlySet<number>;
    lanes: HTMLElement;
  }>
) => {
  const { dayOfRow, foldedDays, lanes } = options;
  const tileRows = new Set<number>();
  const liveRows = new Set<number>();
  const liveCols = new Set<number>();
  const visibleCells: HTMLElement[] = [];

  for (const cell of lanes.querySelectorAll<HTMLElement>(
    "[data-room-lanes-cell]"
  )) {
    const visible =
      cell.querySelector("[data-session-wrapper]:not([hidden])") !== null;

    const row = Number(cell.dataset.tileRow);
    const folded = foldedDays.has(dayOfRow.get(row) ?? -1);
    const hidden = !visible || folded;

    if (cell.hidden !== hidden) {
      cell.hidden = hidden;
    }

    for (let offset = 0; offset < Number(cell.dataset.tileSpan); offset += 1) {
      tileRows.add(row + offset);

      if (visible) {
        liveRows.add(row + offset);
      }
    }

    if (visible) {
      liveCols.add(Number(cell.dataset.tileCol));

      if (!folded) {
        visibleCells.push(cell);
      }
    }
  }

  return { liveCols, liveRows, tileRows, visibleCells };
};

const collapseEmptyTracks = (lanes: HTMLElement) => {
  const rowCount = Number(lanes.dataset.rows);
  const roomCount = Number(lanes.dataset.rooms);

  const dayOfRow = new Map(
    [...numbered(lanes, "[data-lane-day]", (el) => el.dataset.laneDay)].map(
      ([row, day]) => [row, Number(day)]
    )
  );

  const trackOfRow = numbered(
    lanes,
    "[data-row-track]",
    (el) => el.dataset.rowTrack
  );

  const foldedDays = new Set<number>();
  const seamRows = new Set<number>();

  for (const heading of lanes.querySelectorAll<HTMLElement>(
    "[data-lane-day-heading]"
  )) {
    if ("folded" in heading.dataset) {
      foldedDays.add(Number(heading.dataset.laneDayHeading));
    }

    if (heading.dataset.laneRow !== undefined) {
      seamRows.add(Number(heading.dataset.laneRow));
    }
  }

  const { liveCols, liveRows, tileRows, visibleCells } = scanCells({
    dayOfRow,
    foldedDays,
    lanes,
  });

  layoutVisibleConflicts(visibleCells);

  const tileDays = new Set([...tileRows].map((row) => dayOfRow.get(row) ?? -1));
  const liveDays = new Set([...liveRows].map((row) => dayOfRow.get(row) ?? -1));

  const rowLives = (row: number) => {
    if (seamRows.has(row)) {
      return true;
    }

    const day = dayOfRow.get(row) ?? -1;

    return (
      !foldedDays.has(day) &&
      survives(tileDays.has(day), liveDays.has(day)) &&
      survives(tileRows.has(row), liveRows.has(row))
    );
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

    if (label !== null) {
      const group = cell.dataset.laneGroup ?? "";
      const live = liveCols.has(Number(cell.dataset.laneCol));
      label.classList.toggle("invisible", !live || labelled.has(group));

      if (live) {
        labelled.add(group);
      }
    }
  }

  const columns = [
    "var(--axis-w)",
    ...Array.from({ length: roomCount }, (_unused, index) =>
      liveCols.has(index + 1) ? "var(--col-track)" : "0"
    ),
  ].join(" ");

  for (const grid of lanes.querySelectorAll<HTMLElement>(".room-lanes-grid")) {
    grid.style.gridTemplateColumns = columns;
  }

  lanes.style.setProperty("--live-rooms", String(liveCols.size));

  const body = lanes.querySelector<HTMLElement>(".room-lanes-body");

  if (body !== null) {
    body.style.gridTemplateRows = Array.from(
      { length: rowCount },
      (_unused, index) =>
        rowLives(index + 1)
          ? `var(--row-track-${trackOfRow.get(index + 1) ?? "0"}, var(--row-track))`
          : "0"
    ).join(" ");
  }

  if (lanes.hidden !== (liveCols.size === 0)) {
    lanes.hidden = liveCols.size === 0;
  }
};

const mountDayMirrors = (
  options: Readonly<{
    lanes: HTMLElement;
    scroller: HTMLElement;
    signal: AbortSignal;
  }>
) => {
  const { lanes, scroller, signal } = options;

  const overlay = scroller.parentElement?.querySelector<HTMLElement>(
    "[data-room-lanes-overlays]"
  );

  if (overlay === null || overlay === undefined) {
    return constVoid;
  }

  const pairs = [
    ...scroller.querySelectorAll<HTMLElement>(".room-lanes-day"),
  ].flatMap((seam) => {
    const source = seam.querySelector<HTMLElement>("h3");

    if (source === null) {
      return [];
    }

    const mirror = source.cloneNode(true);

    if (!(mirror instanceof HTMLElement)) {
      return [];
    }

    mirror.classList.add("room-lanes-day-mirror");
    mirror.setAttribute("aria-hidden", "true");
    mirror.querySelector("[data-day-fold]")?.setAttribute("tabindex", "-1");
    overlay.append(mirror);
    seam.classList.add("room-lanes-day-mirrored");

    return [{ mirror, source }];
  });

  const sync = () => {
    const overlayTop = overlay.getBoundingClientRect().top;

    const tops = pairs.map(
      ({ source }) => source.getBoundingClientRect().top - overlayTop
    );

    for (const [index, { mirror, source }] of pairs.entries()) {
      mirror.style.top = `${tops[index] ?? 0}px`;

      const state = source
        .querySelector("[data-day-fold]")
        ?.getAttribute("aria-expanded");

      if (state !== null && state !== undefined) {
        mirror
          .querySelector("[data-day-fold]")
          ?.setAttribute("aria-expanded", state);
      }
    }
  };

  sync();

  const body = lanes.querySelector<HTMLElement>(".room-lanes-body");
  const observer = new ResizeObserver(sync);

  if (body !== null) {
    observer.observe(body);
  }

  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();

      for (const { mirror } of pairs) {
        mirror.remove();
      }
    },
    { once: true }
  );
  globalThis.addEventListener("resize", sync, { signal });

  return sync;
};

const currentDayTracker = (
  options: Readonly<{
    head: HTMLElement;
    lanes: HTMLElement;
    onDay: (date: string) => void;
  }>
) => {
  const [dayOne, ...seams] = [
    ...options.lanes.querySelectorAll<HTMLElement>("[data-day-heading]"),
  ];

  if (dayOne === undefined) {
    return constVoid;
  }

  let shown = "";

  return () => {
    const edge = options.head.getBoundingClientRect().bottom;
    let current = dayOne;

    for (const seam of seams) {
      if (seam.getBoundingClientRect().top > edge) {
        break;
      }

      current = seam;
    }

    const date = current === dayOne ? "" : (current.dataset.day ?? "");

    if (date !== shown) {
      shown = date;
      options.onDay(date);
    }
  };
};

const isInteractive = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest("a, button, input, select, textarea, label") !== null;

const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    ["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(target.tagName));

const bindPanning = (
  options: Readonly<{
    lanes: HTMLElement;
    page: HTMLElement | null;
    scroller: HTMLElement;
    signal: AbortSignal;
  }>
) => {
  const { lanes, page, scroller, signal } = options;
  let spaceHeld = false;
  let hovered = false;
  let pansLive = 0;
  let swallowClick = false;

  signal.addEventListener(
    "abort",
    () => {
      document.documentElement.classList.remove(PAGE_PANNING);
    },
    { once: true }
  );

  const paintReady = () => {
    scroller.classList.toggle(PAN_READY, spaceHeld && hovered);
  };

  document.addEventListener(
    "keydown",
    (event) => {
      if (event.code !== "Space" || isEditable(event.target)) {
        return;
      }

      if (hovered || pansLive > 0) {
        event.preventDefault();
      }

      if (!event.repeat) {
        spaceHeld = true;
        paintReady();
      }
    },
    { signal }
  );

  document.addEventListener(
    "keyup",
    (event) => {
      if (event.code === "Space") {
        spaceHeld = false;
        paintReady();
      }
    },
    { signal }
  );

  globalThis.addEventListener(
    "blur",
    () => {
      spaceHeld = false;
      paintReady();
    },
    { signal }
  );

  lanes.addEventListener(
    "pointerenter",
    () => {
      hovered = true;
      paintReady();
    },
    { signal }
  );

  lanes.addEventListener(
    "pointerleave",
    () => {
      hovered = false;
      paintReady();
    },
    { signal }
  );

  document.addEventListener(
    "click",
    (click) => {
      if (swallowClick) {
        swallowClick = false;
        click.preventDefault();
        click.stopPropagation();
      }
    },
    { capture: true, signal }
  );

  scroller.addEventListener(
    "pointerdown",
    (event) => {
      if (event.pointerType !== "mouse" || event.button !== 0) {
        return;
      }

      if (!spaceHeld && isInteractive(event.target)) {
        return;
      }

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
        { signal: drag.signal }
      );

      const stop = (up: PointerEvent) => {
        if (up.pointerId !== event.pointerId) {
          return;
        }

        pansLive -= 1;
        drag.abort();
        scroller.classList.remove(PANNING);
        document.documentElement.classList.remove(PAGE_PANNING);

        if (panning) {
          swallowClick = true;
          setTimeout(() => {
            swallowClick = false;
          }, 0);
        }
      };

      document.addEventListener(
        "pointermove",
        (move) => {
          if (move.pointerId !== event.pointerId) {
            return;
          }

          if (move.buttons === 0) {
            stop(move);

            return;
          }

          const dx = move.clientX - from.x;
          const dy = move.clientY - from.y;

          if (!panning && Math.abs(dx) < 4 && Math.abs(dy) < 4) {
            return;
          }

          if (!panning) {
            panning = true;
            scroller.classList.add(PANNING);
            document.documentElement.classList.add(PAGE_PANNING);
            document.getSelection()?.removeAllRanges();
          }

          scroller.scrollLeft = from.left - dx;

          if (page !== null) {
            page.scrollTop = from.top - dy;
          }
        },
        { signal: drag.signal }
      );
      document.addEventListener("pointerup", stop, { signal: drag.signal });
      document.addEventListener("pointercancel", stop, {
        signal: drag.signal,
      });
    },
    { signal }
  );
};

const bindScrollers = (
  options: Readonly<{
    lanes: HTMLElement;
    scroller: HTMLElement;
    signal: AbortSignal;
  }>
) => {
  const { lanes, scroller, signal } = options;
  const foot = lanes.querySelector<HTMLElement>("[data-room-lanes-foot]");

  const headGrid = lanes.querySelector<HTMLElement>(
    "[data-room-lanes-head] .room-lanes-grid"
  );

  const trackBody = () => {
    if (headGrid !== null) {
      headGrid.style.translate = `${-scroller.scrollLeft}px`;
    }
  };

  trackBody();

  let mirrored = Number.NaN;

  scroller.addEventListener(
    "scroll",
    () => {
      trackBody();

      if (foot !== null) {
        foot.scrollLeft = scroller.scrollLeft;
        mirrored = foot.scrollLeft;
      }
    },
    { passive: true, signal }
  );

  foot?.addEventListener(
    "scroll",
    () => {
      if (foot.scrollLeft !== mirrored) {
        scroller.scrollLeft = foot.scrollLeft;
      }
    },
    { passive: true, signal }
  );
};

export const startRoomLanes = (
  options: Readonly<{
    lanes: HTMLElement;
    onDay: (date: string) => void;
    signal: AbortSignal;
  }>
) => {
  const { lanes, signal } = options;
  const scroller = lanes.querySelector<HTMLElement>("[data-room-lanes-scroll]");
  const head = lanes.querySelector<HTMLElement>("[data-room-lanes-head]");

  if (scroller === null || head === null) {
    return;
  }

  const page = scroller.closest<HTMLElement>(".app-scroll");
  collapseEmptyTracks(lanes);
  bindScrollers({ lanes, scroller, signal });
  const syncMirrors = mountDayMirrors({ lanes, scroller, signal });
  const syncDay = currentDayTracker({ head, lanes, onDay: options.onDay });
  syncDay();
  const resizedTiles = containRoomTiles({ lanes, signal });

  let queued = 0;

  const queueDay = () => {
    if (queued === 0) {
      queued = requestAnimationFrame(() => {
        queued = 0;
        syncDay();
      });
    }
  };

  const relayout = () => {
    const changedTiles = watchTileWidths(lanes);
    collapseEmptyTracks(lanes);
    resizedTiles(changedTiles());
    syncMirrors();
    queueDay();
  };

  page?.addEventListener("scroll", queueDay, { passive: true, signal });
  globalThis.addEventListener("resize", queueDay, { signal });
  globalThis.addEventListener(
    "resize",
    () => {
      resizedTiles([
        ...lanes.querySelectorAll<HTMLElement>("[data-room-lanes-cell]"),
      ]);
    },
    { signal }
  );
  document.addEventListener("schedule:filtered", relayout, { signal });

  const observer = new MutationObserver(relayout);
  observer.observe(lanes, {
    attributeFilter: ["hidden", "data-folded"],
    attributes: true,
    subtree: true,
  });
  signal.addEventListener(
    "abort",
    () => {
      observer.disconnect();
    },
    { once: true }
  );

  bindPanning({ lanes, page, scroller, signal });
};
