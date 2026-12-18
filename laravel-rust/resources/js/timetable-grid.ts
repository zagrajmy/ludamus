/**
 * Django's `timetable.ts` for the schedule tab: arming a session and clicking the grid to
 * place it, dragging blocks and cards onto a column, the drop verdicts and the offered-time
 * bands, and the shared column width. React draws the grid, the left pane and the conflict
 * panel; this module only reads and decorates that markup, as the Django script does, and
 * tells the page through `timetableChanged` and `timetablePane` events what to reload.
 */

type Confirm = (message: string, action: string | null, run: () => void) => void;

type Listener = (event: never) => void;

// Collected here and attached by `install`, so leaving the page removes every one of them.
const handlers: [string, Listener][] = [];
const on = <K extends keyof DocumentEventMap>(
  type: K,
  listener: (event: DocumentEventMap[K]) => void,
): void => {
  handlers.push([type, listener as Listener]);
};

let csrf = "";
let requestConfirm: Confirm = (message, _action, run) => {
  if (globalThis.confirm(message)) run();
};

interface OfferedWindow {
  end: string;
  start: string;
}

interface Placement {
  availability: OfferedWindow[];
  backUrl: string | null;
  confirmed: boolean;
  duration: number;
  participantsLimit: number;
  sessionPk: string;
}

// Click-to-place mode (armed via clicking a session or an Assign button).
let armed: Placement | null = null;
interface Drag {
  // A copy of the source, tilted to read as picked up, that stands in for it
  // until the drop.
  card: HTMLElement;
  // How far below the block's top edge the pointer holds it, so the block
  // stays under the pointer where it was grabbed instead of jumping to it.
  grabPx: number;
  placement: Placement;
  source: HTMLElement;
}

// Active drag; independent of `armed` so a bare drag also works.
let dragging: Drag | null = null;

// NOTE: timetable.css draws minute 0 this far below each column's top edge.
const GRID_TOP_PX = 20;

// The drag card is the one thing that follows the pointer, so the browser's
// own copy of the dragged card is swapped for a transparent pixel.
let blankDragImage: HTMLImageElement | null = null;
const blankImage = (): HTMLImageElement => {
  if (blankDragImage === null) {
    blankDragImage = new Image();
    blankDragImage.src =
      "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  }
  return blankDragImage;
};

const banner = (): HTMLElement | null => document.getElementById("assign-mode-banner");

const filterBar = (): HTMLElement | null => document.getElementById("filter-bar");

const REJECTED_PLACEMENT = 422;

const grid = (): HTMLElement => document.getElementById("timetable-grid")!;

const dayGrids = (): NodeListOf<HTMLElement> =>
  document.querySelectorAll<HTMLElement>(".timetable-day-grid");

const columns = (): NodeListOf<HTMLElement> =>
  document.querySelectorAll<HTMLElement>(".timetable-column");

const dayGridForColumn = (col: HTMLElement): HTMLElement | null =>
  col.closest<HTMLElement>(".timetable-day-grid");

function pxPerMinute(cal: HTMLElement): number {
  const raw = getComputedStyle(cal).getPropertyValue("--minute-px").trim();
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

// Display in the event's own UTC offset (parsed from data-event-start), not the
// browser's local timezone -- they can disagree with the grid's own labels.
function eventUtcOffsetMinutes(cal: HTMLElement): number {
  const match = /([+-])(\d{2}):(\d{2})$/.exec(cal.dataset.eventStart ?? "");
  if (!match) return 0;
  const sign = match[1] === "-" ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3]));
}

// The instant `minutes` along the day grid's axis, which starts at data-event-start.
const dateAt = (cal: HTMLElement, minutes: number): Date =>
  new Date(new Date(cal.dataset.eventStart!).getTime() + minutes * 60_000);

function formatHm(d: Date, utcOffsetMinutes: number): string {
  const shifted = new Date(d.getTime() + utcOffsetMinutes * 60_000);
  return `${String(shifted.getUTCHours()).padStart(2, "0")}:${String(shifted.getUTCMinutes()).padStart(2, "0")}`;
}

const hoverPreview = (): HTMLElement => {
  let el = document.getElementById("timetable-hover-preview");
  if (!el) {
    el = document.createElement("div");
    el.id = "timetable-hover-preview";
    el.className = "timetable-hover-preview hidden";
    document.body.append(el);
  }
  return el;
};

function hideHoverPreview(): void {
  hoverPreview().classList.add("hidden");
}

function showHoverPreview(text: string, pointer: MouseEvent): void {
  const preview = hoverPreview();
  preview.textContent = text;
  preview.style.left = `${pointer.clientX + 12}px`;
  preview.style.top = `${pointer.clientY + 12}px`;
  preview.classList.remove("hidden");
}

// Inert, so neither the pointer nor assistive tech can reach the copy.
function dragCardFrom(source: HTMLElement): HTMLElement {
  const card = source.cloneNode(true) as HTMLElement;
  for (const name of card.getAttributeNames()) {
    if (name.startsWith("hx-") || name === "draggable") card.removeAttribute(name);
  }
  card.id = "timetable-drag-card";
  card.inert = true;
  return card;
}

function hideDragCard(drag: Drag): void {
  drag.card.remove();
  hideHoverPreview();
}

// The card sits where the drop will land, snapped and sized to the session;
// the time and any warning follow the pointer in the hover preview.
function showDragCard(col: HTMLElement, start: number, drag: Drag, pointer: MouseEvent): void {
  const cal = dayGridForColumn(col);
  if (!cal) return;
  const minutePx = pxPerMinute(cal);
  const { text, verdict } = placementLabel(cal, col, start, drag.placement);

  const height = `${blockHeightPx(minutePx, drag.placement)}px`;
  drag.card.style.top = `${start * minutePx + GRID_TOP_PX}px`;
  drag.card.style.height = height;
  drag.card.style.minHeight = height;
  drag.card.dataset.verdict = verdict ?? "";
  if (drag.card.parentElement !== col) col.append(drag.card);
  showHoverPreview(text, pointer);
}

const blockHeightPx = (minutePx: number, placement: Placement): number =>
  Math.max(20, placement.duration * minutePx);

function parseAvailability(raw: string | undefined): OfferedWindow[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OfferedWindow =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as OfferedWindow).start === "string" &&
        typeof (item as OfferedWindow).end === "string",
    );
  } catch {
    return [];
  }
}

function clearAvailabilityOverlays(): void {
  for (const el of document.querySelectorAll<HTMLElement>(".timetable-offered")) el.remove();
}

// Offered times have hours, so the hint can paint the band the facilitator
// actually offered. It stays advice: every other hour is still droppable.
function renderAvailabilityOverlays(): void {
  clearAvailabilityOverlays();
  const offered = (armed ?? dragging?.placement)?.availability ?? [];
  if (offered.length === 0) return;

  for (const cal of dayGrids()) {
    const { eventStart } = cal.dataset;
    if (!eventStart) continue;
    const totalMinutes = Number(cal.dataset.totalMinutes);
    if (!totalMinutes) continue;

    const eventStartMs = new Date(eventStart).getTime();
    const minutePx = pxPerMinute(cal);
    const pxPerMs = minutePx / 60_000;
    const totalHeightPx = totalMinutes * minutePx;
    const utcOffsetMinutes = eventUtcOffsetMinutes(cal);

    for (const window of offered) {
      const startMs = new Date(window.start).getTime();
      const endMs = new Date(window.end).getTime();
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;

      const top = Math.max(0, (startMs - eventStartMs) * pxPerMs);
      const bottom = Math.min(totalHeightPx, (endMs - eventStartMs) * pxPerMs);
      if (bottom <= top) continue;

      const label = `${grid().dataset.offeredLabel ?? ""} ${formatHm(new Date(startMs), utcOffsetMinutes)} – ${formatHm(new Date(endMs), utcOffsetMinutes)}`;
      for (const col of cal.querySelectorAll<HTMLElement>(".timetable-column")) {
        const band = document.createElement("div");
        band.className = "timetable-offered";
        // Named, so the hours a facilitator offered reach assistive tech too.
        band.setAttribute("role", "img");
        band.setAttribute("aria-label", label);
        band.style.top = `calc(${top}px + 20px)`;
        band.style.height = `${bottom - top}px`;
        col.append(band);
      }
    }
  }
}

// The same rule as the server's capacity conflict: a room with no capacity
// set holds anything.
function roomTooSmall(col: HTMLElement, placement: Placement): boolean {
  const { capacity } = col.dataset;
  return capacity !== undefined && Number(capacity) < placement.participantsLimit;
}

function markColumnsActive(placement: Placement | null): void {
  for (const col of columns()) {
    col.classList.toggle("assign-mode-active", placement !== null);
    col.classList.toggle("room-too-small", placement !== null && roomTooSmall(col, placement));
  }
}

type DropVerdict = "closed" | "occupied" | "tooSmall";

// Blocks on the grid state their place in data-start-minutes and
// data-duration-minutes, on the same axis a drop is measured on.
function blocksOverlap(
  col: HTMLElement,
  selector: string,
  [start, end]: [number, number],
  skipSessionPk?: string,
): boolean {
  return [...col.querySelectorAll<HTMLElement>(selector)].some((el) => {
    if (skipSessionPk !== undefined && el.dataset.sessionPk === skipSessionPk) return false;
    const blockStart = Number(el.dataset.startMinutes);
    const blockEnd = blockStart + Number(el.dataset.durationMinutes);
    return blockStart < end && start < blockEnd;
  });
}

// Every verdict is a warning: the server accepts the drop and reports the
// clash, or widens the day for an hour past its end.
function dropVerdict(
  cal: HTMLElement,
  col: HTMLElement,
  start: number,
  placement: Placement,
): DropVerdict | null {
  const range: [number, number] = [start, start + placement.duration];
  // The "No space" column (blank data-space-pk) is no room, so sessions in it
  // share nothing and stacking them is no clash.
  const isRoom = col.dataset.spacePk !== "";
  if (isRoom && blocksOverlap(col, ".timetable-session", range, placement.sessionPk)) {
    return "occupied";
  }
  if (roomTooSmall(col, placement)) return "tooSmall";
  if (range[1] > Number(cal.dataset.totalMinutes)) return "closed";
  return null;
}

const VERDICT_LABEL_KEYS: Record<DropVerdict, string> = {
  closed: "dropClosed",
  occupied: "dropOccupied",
  tooSmall: "dropTooSmall",
};

// One label for the hover preview and the drag guide, so the two cannot drift.
function placementLabel(
  cal: HTMLElement,
  col: HTMLElement,
  start: number,
  placement: Placement,
): { text: string; verdict: DropVerdict | null } {
  const utcOffsetMinutes = eventUtcOffsetMinutes(cal);
  const times = `${formatHm(dateAt(cal, start), utcOffsetMinutes)} – ${formatHm(dateAt(cal, start + placement.duration), utcOffsetMinutes)}`;
  const verdict = dropVerdict(cal, col, start, placement);
  const reason = verdict ? grid().dataset[VERDICT_LABEL_KEYS[verdict]] : "";
  return { text: reason ? `${times} · ${reason}` : times, verdict };
}

// Every filter control submits the page, which would drop the armed session
// on the floor. `inert` takes the whole bar out of pointer, keyboard and AT
// reach in one attribute -- no per-control `disabled` bookkeeping to undo.
function markFiltersInert(inert: boolean): void {
  const bar = filterBar();
  if (!bar) return;
  bar.toggleAttribute("inert", inert);
  bar.classList.toggle("filter-bar-inert", inert);
}

function enterAssignMode(placement: Placement): void {
  armed = placement;
  banner()?.classList.remove("hidden");
  markColumnsActive(placement);
  markFiltersInert(true);
  renderAvailabilityOverlays();
}

function exitAssignMode(): void {
  armed = null;
  banner()?.classList.add("hidden");
  markColumnsActive(null);
  markFiltersInert(false);
  clearAvailabilityOverlays();
  hideHoverPreview();
}

function placementFromAssignButton(btn: HTMLElement): Placement {
  return {
    availability: parseAvailability(btn.dataset.assignAvailability),
    backUrl: btn.dataset.assignBackUrl ?? null,
    confirmed: btn.dataset.assignConfirmed === "true",
    duration: Number(btn.dataset.assignDuration) || 60,
    participantsLimit: Number(btn.dataset.assignParticipantsLimit) || 0,
    sessionPk: btn.dataset.assignSessionPk!,
  };
}

function placementFromDraggable(el: HTMLElement): Placement {
  const sessionPk = el.dataset.sessionPk!;
  return {
    availability: armed?.sessionPk === sessionPk ? armed.availability : [],
    backUrl: armed?.sessionPk === sessionPk ? armed.backUrl : null,
    confirmed: el.dataset.confirmed === "true",
    duration: Number(el.dataset.duration) || 60,
    participantsLimit: Number(el.dataset.participantsLimit) || 0,
    sessionPk,
  };
}

// The snapped drop time, in minutes along the day grid's axis, for a block
// whose top edge sits `grabPx` above the pointer.
function startMinutesAt(cal: HTMLElement, col: HTMLElement, clientY: number, grabPx = 0): number {
  const slotMinutes = Number(cal.dataset.slotMinutes);
  const snapMinutes = Number(cal.dataset.snapMinutes) || slotMinutes;
  const pxPerSnap = snapMinutes * pxPerMinute(cal);
  const blockTopPx = clientY - grabPx - col.getBoundingClientRect().top - GRID_TOP_PX;
  return Math.max(0, Math.floor(blockTopPx / pxPerSnap) * snapMinutes);
}

function placeAt(placement: Placement, col: HTMLElement, clientY: number, grabPx = 0): void {
  const cal = dayGridForColumn(col);
  if (!cal) return;
  const startDt = dateAt(cal, startMinutesAt(cal, col, clientY, grabPx));
  submitPlacement(placement, col.dataset.spacePk!, startDt);
}

function postPlacement(
  placement: Placement,
  spacePk: string,
  startDt: Date,
  onFail: () => void,
): void {
  const endDt = new Date(startDt.getTime() + placement.duration * 60_000);
  const body = new FormData();
  body.append("session_pk", placement.sessionPk);
  body.append("space_pk", spacePk);
  body.append("start_time", startDt.toISOString());
  body.append("end_time", endDt.toISOString());
  body.append("csrfmiddlewaretoken", csrf);

  fetch(grid().dataset.assignUrl!, {
    body: new URLSearchParams(body as unknown as Record<string, string>),
    credentials: "same-origin",
    headers: { "X-CSRFToken": csrf },
    method: "POST",
  })
    .then(async (resp) => {
      if (resp.ok) {
        document.body.dispatchEvent(new CustomEvent("timetableChanged"));
        if (placement.backUrl !== null) {
          document.body.dispatchEvent(
            new CustomEvent("timetablePane", { detail: placement.backUrl }),
          );
        }
        return;
      }
      // Only a rejected placement answers with a reason in plain text. Any
      // other status carries a rendered error page, which must not reach alert().
      let reason = "";
      if (resp.status === REJECTED_PLACEMENT) {
        try {
          const text = await resp.text();
          reason = text.trim();
        } catch {
          reason = "";
        }
      }
      alert(reason || `Could not place session (server returned ${resp.status}).`);
      onFail();
    })
    .catch(() => {
      alert("Network error placing session. Please try again.");
      onFail();
    });
}

// Moving a confirmed program item clears its confirmation server-side, so the
// drop is gated behind the shared confirm dialog before anything is sent.
function submitPlacement(placement: Placement, spacePk: string, startDt: Date): void {
  const run = (): void => {
    if (armed?.sessionPk === placement.sessionPk) exitAssignMode();
    postPlacement(placement, spacePk, startDt, () => enterAssignMode(placement));
  };
  if (placement.confirmed) {
    const { confirmMove, confirmMoveAction } = grid().dataset;
    requestConfirm(confirmMove ?? "", confirmMoveAction ?? null, run);
  } else {
    run();
  }
}

// Delegate clicks: Assign buttons arm the mode, an armed grid click places.
on("click", (e) => {
  const target = e.target as Element;

  const assignBtn = target.closest<HTMLElement>("[data-assign-session-pk]");
  if (assignBtn) {
    enterAssignMode(placementFromAssignButton(assignBtn));
    return;
  }

  // A click on a placed session selects it (detail pane + re-arm via
  // htmx:load) — it must never double as a placement click for the
  // previously armed session.
  if (armed && !target.closest(".timetable-session")) {
    const col = target.closest<HTMLElement>(".timetable-column.assign-mode-active");
    if (col) {
      const clientY = e instanceof MouseEvent ? e.clientY : col.getBoundingClientRect().top;
      placeAt(armed, col, clientY);
    }
  }
});

// Drag & drop: session cards in the left pane and placed sessions on the grid
// are draggable; dropping on a column places the session at the drop time. A
// copy of the card (showDragCard) tracks the snapped drop position while dragging.
on("dragstart", (e) => {
  const el = (e.target as Element).closest?.<HTMLElement>('[draggable="true"][data-session-pk]');
  if (!el || !e.dataTransfer) return;
  const placement = placementFromDraggable(el);
  const cal = document.querySelector<HTMLElement>(".timetable-day-grid");
  const maxGrabPx = cal ? blockHeightPx(pxPerMinute(cal), placement) : 0;
  dragging = {
    card: dragCardFrom(el),
    grabPx: Math.min(Math.max(0, e.clientY - el.getBoundingClientRect().top), maxGrabPx),
    placement,
    source: el,
  };
  e.dataTransfer.effectAllowed = "move";
  e.dataTransfer.setData("text/plain", placement.sessionPk);
  e.dataTransfer.setDragImage(blankImage(), 0, 0);
  // NOTE: Chrome cancels a drag whose source changes look inside dragstart.
  requestAnimationFrame(() => {
    if (dragging?.source === el) el.classList.add("is-drag-source");
  });
  // The drag card already says where the drop lands and why it may not fit,
  // so the tint click-to-place uses to mark the grid stays off while dragging.
  markColumnsActive(null);
  renderAvailabilityOverlays();
});

on("dragover", (e) => {
  if (!dragging) return;
  const col = (e.target as Element).closest?.<HTMLElement>(".timetable-column");
  if (!col) {
    hideDragCard(dragging);
    return;
  }
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
  const cal = dayGridForColumn(col);
  if (cal) showDragCard(col, startMinutesAt(cal, col, e.clientY, dragging.grabPx), dragging, e);
});

on("drop", (e) => {
  if (!dragging) return;
  const col = (e.target as Element).closest?.<HTMLElement>(".timetable-column");
  if (col) {
    e.preventDefault();
    placeAt(dragging.placement, col, e.clientY, dragging.grabPx);
  }
  endDrag();
});

// Safe to call twice: a drop ends the drag, and dragend follows it.
function endDrag(): void {
  if (dragging) {
    hideDragCard(dragging);
    dragging.source.classList.remove("is-drag-source");
    dragging = null;
  }
  markColumnsActive(armed);
  if (armed) {
    renderAvailabilityOverlays();
  } else {
    clearAvailabilityOverlays();
  }
}

on("dragend", endDrag);

// Live snapped-time preview near the cursor while in assign mode
on("mousemove", (e) => {
  if (!armed) return;
  const col = (e.target as Element).closest<HTMLElement>(".timetable-column.assign-mode-active");
  if (!col) {
    hideHoverPreview();
    return;
  }

  const cal = dayGridForColumn(col);
  if (!cal) return;

  showHoverPreview(placementLabel(cal, col, startMinutesAt(cal, col, e.clientY), armed).text, e);
});

on("mouseleave", hideHoverPreview);

// Cancel button — delegated so it survives HTMX swaps of any ancestor
on("click", (e) => {
  const target = e.target as Element;
  if (target.closest("#assign-mode-cancel")) {
    exitAssignMode();
  }
});

on("keydown", (e) => {
  if (e.key === "Escape" && armed) {
    exitAssignMode();
  }
});

// --- Column width -----------------------------------------------------------
// Every column is one CSS track of the same width, so a single stored number
// drives the whole calendar. It lives on the document element rather than on
// the calendar, which HTMX replaces wholesale on every pagination or refresh.
// The default is the CSS fallback in timetable.css, never restated here.

const COLUMN_WIDTH_KEY = "timetable.columnWidth";
const COLUMN_WIDTH_MIN = 80;
const COLUMN_WIDTH_MAX = 512;
const COLUMN_WIDTH_STEP = 16;
const GRIP_FALLBACK_PX = 14;
const COLUMN_WIDTH_KEY_STEPS: Record<string, number> = {
  ArrowLeft: -COLUMN_WIDTH_STEP,
  ArrowRight: COLUMN_WIDTH_STEP,
};

const resizer = (): HTMLElement | null =>
  document.querySelector<HTMLElement>(".timetable-column-resizer");

const roomCells = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>(".timetable-room-cell"),
];

const clampColumnWidth = (px: number): number =>
  Math.round(Math.min(COLUMN_WIDTH_MAX, Math.max(COLUMN_WIDTH_MIN, px)));

// The rendered width, not the stored one: under the stored width the tracks
// stretch to fill the calendar (`minmax(w, 1fr)`), and that is what the handle
// has to report and step from. Reads layout, so never call it mid-drag.
const renderedColumnWidth = (): number =>
  roomCells()[0]?.getBoundingClientRect().width ?? COLUMN_WIDTH_MIN;

function storedColumnWidth(): number | null {
  let raw = "";
  try {
    raw = localStorage.getItem(COLUMN_WIDTH_KEY) ?? "";
  } catch {
    return null;
  }
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? clampColumnWidth(parsed) : null;
}

function remember(width: number | null): void {
  try {
    if (width === null) {
      localStorage.removeItem(COLUMN_WIDTH_KEY);
    } else {
      localStorage.setItem(COLUMN_WIDTH_KEY, String(width));
    }
  } catch {
    // NOTE: without storage the width lasts until the page is left.
  }
}

// Paint only. Runs per pointermove, so it touches nothing but the property.
const applyColumnWidth = (width: number): void =>
  document.documentElement.style.setProperty("--timetable-column-width", `${width}px`);

// The bounds live here alone; the template ships a static separator and this is
// what promotes it to a focusable one, so a missing bundle leaves no dead tab
// stop behind.
function announceColumnWidth(): void {
  const handle = resizer();
  if (!handle) return;
  const now = Math.round(renderedColumnWidth());
  handle.tabIndex = 0;
  handle.setAttribute("aria-valuemin", String(COLUMN_WIDTH_MIN));
  handle.setAttribute("aria-valuemax", String(COLUMN_WIDTH_MAX));
  handle.setAttribute("aria-valuenow", String(now));
  handle.setAttribute("aria-valuetext", `${now} px`);
}

// Paint, persist and announce together -- for the discrete changes (keyboard,
// end of a drag), never for a drag frame.
function commitColumnWidth(width: number): void {
  applyColumnWidth(width);
  remember(width);
  announceColumnWidth();
}

function resetColumnWidth(): void {
  document.documentElement.style.removeProperty("--timetable-column-width");
  remember(null);
  announceColumnWidth();
}

// Every room border is a grip (a ::after, so there are no nodes to hit): a
// pointerdown counts as a grab when it lands within one grip of the right edge.
function grabbedCell(e: PointerEvent): HTMLElement | null {
  const cell = (e.target as Element).closest?.<HTMLElement>(".timetable-room-cell");
  if (!cell) return null;
  // Measured off the one real handle, which the same custom property sizes, so
  // the grip width stays in CSS instead of being restated here in pixels.
  const grip = resizer()?.getBoundingClientRect().width || GRIP_FALLBACK_PX;
  return e.clientX >= cell.getBoundingClientRect().right - grip ? cell : null;
}

// The grabbed border closes `index + 1` equal columns counted from where the
// first one starts, so the travel divides by that many. Widening pushes every
// column left of the border along too, and folding that into the same step is
// what keeps the border under the cursor instead of running away from it.
function columnWidthFromPointer(index: number, left: number, clientX: number): number {
  return clampColumnWidth((clientX - left) / (index + 1));
}

on("pointerdown", (e) => {
  const cell = e.button === 0 ? grabbedCell(e) : null;
  if (!cell) return;
  e.preventDefault();

  const cells = roomCells();
  const index = cells.indexOf(cell);
  const [first] = cells;
  if (index === -1 || !first) return;

  // Measured once: the drag reads no layout after this, and the first column's
  // left edge cannot move -- the time column ahead of it is a fixed track.
  const { left } = first.getBoundingClientRect();
  // Resize from wherever inside the grip the drag started, so the border does
  // not jump to the cursor on the first move.
  const grabOffset = e.clientX - cell.getBoundingClientRect().right;

  const target = e.target as HTMLElement;
  target.setPointerCapture(e.pointerId);
  cell.classList.add("is-resizing");
  document.documentElement.classList.add("timetable-resizing");

  let width = renderedColumnWidth();
  const onMove = (move: PointerEvent): void => {
    width = columnWidthFromPointer(index, left, move.clientX - grabOffset);
    applyColumnWidth(width);
  };
  const onEnd = (): void => {
    target.removeEventListener("pointermove", onMove);
    target.removeEventListener("pointerup", onEnd);
    target.removeEventListener("pointercancel", onEnd);
    cell.classList.remove("is-resizing");
    document.documentElement.classList.remove("timetable-resizing");
    commitColumnWidth(width);
  };

  target.addEventListener("pointermove", onMove);
  target.addEventListener("pointerup", onEnd);
  target.addEventListener("pointercancel", onEnd);
});

on("dblclick", (e) => {
  if (grabbedCell(e as unknown as PointerEvent)) resetColumnWidth();
});

on("keydown", (e) => {
  if (!(e.target as Element).closest?.(".timetable-column-resizer")) return;

  if (e.key in COLUMN_WIDTH_KEY_STEPS) {
    e.preventDefault();
    commitColumnWidth(clampColumnWidth(renderedColumnWidth() + COLUMN_WIDTH_KEY_STEPS[e.key]));
  } else if (e.key === "Home") {
    e.preventDefault();
    commitColumnWidth(COLUMN_WIDTH_MIN);
  } else if (e.key === "End") {
    e.preventDefault();
    commitColumnWidth(COLUMN_WIDTH_MAX);
  }
});

/** Loading any pane cancels a mode armed from a previous session (Django's `htmx:load`). */
export function paneChanged(): void {
  exitAssignMode();
}

/** Re-applies assignment mode and the resize handle after the grid is redrawn. */
export function gridChanged(): void {
  if (armed) {
    banner()?.classList.remove("hidden");
    markColumnsActive(armed);
    markFiltersInert(true);
    renderAvailabilityOverlays();
  }
  announceColumnWidth();
}

/** Attaches the page's listeners; returns what removes them. */
export function install(token: string, confirm: Confirm): () => void {
  csrf = token;
  requestConfirm = confirm;
  const controller = new AbortController();
  for (const [type, listener] of handlers) {
    document.addEventListener(type, listener as EventListener, { signal: controller.signal });
  }
  const storedWidth = storedColumnWidth();
  if (storedWidth !== null) applyColumnWidth(storedWidth);
  announceColumnWidth();
  return () => {
    controller.abort();
    exitAssignMode();
  };
}
