// Django's `room-lanes.ts`, nearly verbatim: the rooms grid is rendered as Django renders it,
// and this script does on it what Django's does (collapse filtered tracks, repack conflicts,
// mirror day seams, name the current day, sync the head and foot scrollers, pan like a map).
// Mounted by RoomLanes.tsx in place of Django's htmx hooks; the day folds Django keeps in
// schedule-fold.ts are here too, for the grid's own headings.

// Grid tracks are server-rendered, so filtering — which only hides the tiles
// (session-filters.ts) — leaves every emptied row holding its height and
// every emptied room column its --col-min: three surviving sessions scattered
// across a full-size table the reader has to scroll. Collapse the tracks that
// no longer carry a visible tile, and hide the axis labels, gridlines, and
// column rules that belong to them.
// The track sizes themselves stay in room-lanes.css and the served
// --row-track-<minutes> built from them, and are named, never copied, here: a
// track list built from literals would drift from the served one, silently and
// with nothing to catch it.
import { eventTimeZone, programmeDate, programmeDayStartHour } from "./schedule-now";

const COLLAPSED = "room-lanes-collapsed";

// A track survives if anything visible is on it, or if nothing ever was: a row
// no tile covered is a break in the programme, and the server renders it at
// full height. Collapsing it would leave a cleared filter showing a
// different schedule than the first load did. The same rule decides whether a
// whole day survives, one scale up.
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

  // Every row declares the day it belongs to; the map also serves the folding
  // below, so it is built before the cells are walked.
  const dayOfRow = new Map<number, number>();
  for (const el of lanes.querySelectorAll<HTMLElement>("[data-lane-day]")) {
    dayOfRow.set(Number(el.dataset.laneRow), Number(el.dataset.laneDay));
  }
  // The track each row asks for, as the server named it: its length in
  // minutes, or "fold" for a row that stands in for hours of lull.
  const trackOfRow = new Map<number, string>();
  for (const el of lanes.querySelectorAll<HTMLElement>("[data-row-track]")) {
    trackOfRow.set(Number(el.dataset.laneRow), el.dataset.rowTrack ?? "0");
  }
  // A folded day (schedule-fold.ts) keeps its seam row as the way back in and
  // gives up everything else. Its tiles still count as live for the columns —
  // folding a day must not reshuffle the room set the other days read against.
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

  // The same rule one scale up: a filter that empties a whole day takes the
  // day's blank hours with it. Its seam stays, as a folded day's does: the day
  // names are the reader's map of the event, and a night session crossing the
  // seam must not take the day with it when a filter hides the session. A seam
  // standing between two lulls is also what keeps their fold labels apart.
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

  // The parent-space label is printed once, above the first column of its run,
  // so collapsing that column takes the label with it. Reprint it on the first
  // column of the run still standing — by group key, not name, since two
  // branches can carry the same parent name.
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
  // The grid's min width is calc(--axis-w + --live-rooms * --col-min); the
  // surviving columns are what it must now fit. --rooms is the server's input
  // and is never written back, so the stylesheet's repeat() keeps a valid count.
  lanes.style.setProperty("--live-rooms", String(liveCols.size));

  const body = lanes.querySelector<HTMLElement>(".room-lanes-body");
  if (body) {
    // Each row takes its own share of an hour's height, named — never
    // recomputed — from the --row-track-<minutes> the template served for the
    // lengths this schedule uses. A day seam carries no length and is keyed on
    // zero. The var() falls back for a page whose nonced style never applied:
    // an inline declaration naming a variable nothing defined computes to
    // nothing, and would take every explicit row with it.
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
    // The clone is presentation only: the overlay swallows no pointers and the
    // real button below takes the click, so its copy must not take a tab stop.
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
      // The chevron the reader sees is the mirror's; keep it pointing the way
      // the fold state says.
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
  // Day one's heading is first and carries no row of its own (it is sr-only, so
  // it is out of flow and has no position to compare); every heading after it is
  // a seam that scrolls. So day one is the standing answer, not a snapshot of
  // the label this closure also writes to.
  const [dayOne, ...seams] = [...lanes.querySelectorAll<HTMLElement>("[data-day-heading]")];
  if (!label || !dayOne) return null;

  return () => {
    // The last seam that has passed under the header names the day whose rows
    // the reader is looking at.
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
    // The bar is also the shown day's fold toggle (schedule-fold.ts): tell it
    // which day it is holding and how that day currently stands. Guarded like
    // the text writes above — this runs on every scroll tick.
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

// A drag starting on one of these stays a click (or a text caret), unless
// Space says the whole grid is a map right now.
const isInteractive = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest("a, button, input, select, textarea, label") !== null;

// Space must keep typing spaces wherever text is being written.
const isEditable = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(target.tagName));

// Django's `schedule-fold.ts`, for the grid: a day heading folds its day, the sticky bar folds
// the day it names, and days already behind the event's today arrive folded unless every day
// is over (a finished convention is an archive).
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

// Node's `room-tile-containment.ts`: a tile off screen skips style and paint once its natural
// height is known, measured when the page is idle and again after anything resizes tiles.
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

  // Map-style panning: Space over the grid arms a pan from anywhere, even a
  // session tile; without it a drag pans only from the background, so tile
  // links keep their clicks. Bound to the body scroller, not the head/foot
  // strips — Firefox delivers pointer events for native scrollbar drags, and
  // a pan starting there would fight the very handles this view added.
  // Mouse only: touch already pans natively.
  let spaceHeld = false;
  // The whole .room-lanes under the pointer, not just the body scroller: the
  // sticky head overlays the grid's top edge, so a pan routinely parks the
  // pointer there — and an un-guarded Space over it pages the app scroller.
  let hovered: HTMLElement | null = null;
  // Gestures currently between pointerdown and their stop: a drag can carry
  // the pointer clear off the component, and Space must stay swallowed there
  // too, or its auto-repeat pages the scroller ~30×/s while pointermove snaps
  // it back — a runaway the user sees as glitching, fast scrolling.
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
      // Swallow the default on repeats too — each un-prevented one pages the
      // app scroller down mid-gesture.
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
  // A window switch swallows the keyup; a stuck spaceHeld would turn the
  // next tile click into a pan.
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
    // schedule:filtered rides the swapped-in grid too: the listener closes over
    // this instance of .room-lanes, so it goes out with the shared controller
    // instead of collapsing tracks in a detached tree.
    if (lanes) {
      let columns = collapseEmptyTracks(lanes);
      const remeasureTiles = containRoomTiles(lanes, signal);
      document.addEventListener(
        "schedule:filtered",
        () => {
          // A filter changes tile widths only when columns collapse or conflicts repack.
          // Repacked tiles have already dropped their size in layoutConflict.
          const next = collapseEmptyTracks(lanes);
          remeasureTiles(next !== columns);
          columns = next;
        },
        { signal },
      );
    }
    // The strip's offset; room-lanes.css has the mechanism. Where its scroll
    // timeline resolves the animation owns this property and the write is
    // inert, and where it does not — no scroll timelines, or a name that
    // stopped resolving — the write is the whole mechanism. Unconditional, so
    // there is no moment at which it was decided: a check taken once at init
    // cannot cover a timeline that stops resolving later, which is the case
    // worth covering. It costs nothing to keep — with and without it a scroll
    // frame measures the same 16.7ms under 4x throttle — and the foot below is
    // written on every engine regardless.
    const trackBody = (): void => {
      if (headGrid) headGrid.style.translate = `${-scroller.scrollLeft}px`;
    };
    trackBody();

    // The foot scrolls for real: its scrollbar is the grid's handle, so it
    // writes back through the scroller, whose own handler moves it in turn.
    //
    // The write-back has to recognise the offset it put there itself, and it
    // compares against what actually landed rather than what it asked for —
    // the foot clamps to its own range. Assigning a scrollLeft an element
    // already holds fires no scroll event, so on a main-thread scroll the echo
    // dies on its own; a touch fling does not scroll on the main thread, and
    // by the time that echo arrives the body has moved on, so an unguarded
    // write-back drags the fling back to where the last frame started.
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

    // Vertical pan moves the page scroller — the grid clips its own y-overflow.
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
      // Collapsing tracks moves every seam without scrolling anything.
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
    // A pan's trailing click must not land on whatever the pointer stops
    // over. Same pattern as the timeline rail's scrub: a real pan arms the
    // swallow, the synthesized click (when any) fires before the timeout, and
    // the timeout keeps a click-less gesture from eating the next real tap.
    // Like the rail, the gesture avoids setPointerCapture and pointerdown
    // preventDefault — the swallow plus the dragstart guard below cover what
    // they would, without cancelling the compat mouse stream.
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
        // Dragging a link or selected text must pan, not start a native drag
        // — a dragstart also makes Firefox cancel the pointer stream.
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
        // The drag listeners live on the document, so they hear the gesture
        // wherever the pointer roams — no capture needed.
        document.addEventListener(
          "pointermove",
          (move) => {
            if (move.pointerId !== event.pointerId) return;
            // A missed pointerup — window switch or context menu mid-drag —
            // would otherwise leave the gesture panning on button-less hovers.
            if (move.buttons === 0) {
              stop(move);
              return;
            }
            const dx = move.clientX - from.x;
            const dy = move.clientY - from.y;
            // The 4px threshold keeps a plain click from becoming a micro-pan.
            if (!panning && Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
            if (!panning) {
              panning = true;
              scroller.classList.add(PANNING);
              document.documentElement.classList.add(PAGE_PANNING);
              // The pre-threshold pixels may have started a text selection;
              // PANNING's user-select only stops it growing further.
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
