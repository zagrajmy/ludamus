import { requestConfirm } from "./confirm";
import { csrfToken } from "./post-json";
import { cloneOf, closestTarget, eventDetail } from "./dom";
import { isRecord, isText, type Json, type JsonRecord } from "./json";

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

let armed: Placement | null = null;
interface Drag {
  card: HTMLElement;
  grabPx: number;
  placement: Placement;
  source: HTMLElement;
}

let dragging: Drag | null = null;

const GRID_TOP_PX = 20;

const blankDragImage = new Image();
blankDragImage.src =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

const banner = () => document.getElementById("assign-mode-banner")!;

const filterBar = () => document.getElementById("filter-bar");

const REJECTED_PLACEMENT = 422;

const grid = () => document.getElementById("timetable-grid")!;

const dayGrids = () => document.querySelectorAll<HTMLElement>(".timetable-day-grid");

const columns = () => document.querySelectorAll<HTMLElement>(".timetable-column");

const dayGridForColumn = (col: HTMLElement) => col.closest<HTMLElement>(".timetable-day-grid");

function pxPerMinute(cal: HTMLElement) {
  const raw = getComputedStyle(cal).getPropertyValue("--minute-px").trim();
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

function eventUtcOffsetMinutes(cal: HTMLElement) {
  const match = /([+-])(\d{2}):(\d{2})$/.exec(cal.dataset.eventStart ?? "");
  if (!match) return 0;
  const sign = match[1] === "-" ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3]));
}

const dateAt = (cal: HTMLElement, minutes: number) =>
  new Date(new Date(cal.dataset.eventStart!).getTime() + minutes * 60_000);

function formatHm(d: Date, utcOffsetMinutes: number) {
  const shifted = new Date(d.getTime() + utcOffsetMinutes * 60_000);
  return `${String(shifted.getUTCHours()).padStart(2, "0")}:${String(shifted.getUTCMinutes()).padStart(2, "0")}`;
}

const hoverPreview = () => {
  let el = document.getElementById("timetable-hover-preview");
  if (!el) {
    el = document.createElement("div");
    el.id = "timetable-hover-preview";
    el.className = "timetable-hover-preview hidden";
    document.body.append(el);
  }
  return el;
};

function hideHoverPreview() {
  hoverPreview().classList.add("hidden");
}

function showHoverPreview(text: string, pointer: MouseEvent) {
  const preview = hoverPreview();
  preview.textContent = text;
  preview.style.left = `${pointer.clientX + 12}px`;
  preview.style.top = `${pointer.clientY + 12}px`;
  preview.classList.remove("hidden");
}

function dragCardFrom(source: HTMLElement) {
  const card = cloneOf(source);
  for (const name of card.getAttributeNames()) {
    if (name.startsWith("hx-") || name === "draggable") card.removeAttribute(name);
  }
  card.id = "timetable-drag-card";
  card.inert = true;
  return card;
}

function hideDragCard(drag: Drag) {
  drag.card.remove();
  hideHoverPreview();
}

function showDragCard(col: HTMLElement, start: number, drag: Drag, pointer: MouseEvent) {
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

const blockHeightPx = (minutePx: number, placement: Placement) =>
  Math.max(20, placement.duration * minutePx);

function parseAvailability(raw: string | undefined) {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item: Json): item is JsonRecord & OfferedWindow =>
        isRecord(item) && isText(item.start) && isText(item.end),
    );
  } catch {
    return [];
  }
}

function clearAvailabilityOverlays() {
  for (const el of document.querySelectorAll<HTMLElement>(".timetable-offered")) el.remove();
}

function addOfferedBands(
  cal: HTMLElement,
  { height, label, top }: { height: number; label: string; top: number },
) {
  for (const col of cal.querySelectorAll<HTMLElement>(".timetable-column")) {
    const band = document.createElement("div");
    band.className = "timetable-offered";
    band.setAttribute("role", "img");
    band.setAttribute("aria-label", label);
    band.style.top = `calc(${top}px + 20px)`;
    band.style.height = `${height}px`;
    col.append(band);
  }
}

function renderAvailabilityOverlays() {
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
      addOfferedBands(cal, { height: bottom - top, label, top });
    }
  }
}

function roomTooSmall(col: HTMLElement, placement: Placement) {
  const { capacity } = col.dataset;
  return capacity !== undefined && Number(capacity) < placement.participantsLimit;
}

function markColumnsActive(placement: Placement | null) {
  for (const col of columns()) {
    col.classList.toggle("assign-mode-active", placement !== null);
    col.classList.toggle("room-too-small", placement !== null && roomTooSmall(col, placement));
  }
}

type DropVerdict = "closed" | "occupied" | "tooSmall";

function blocksOverlap(
  col: HTMLElement,
  selector: string,
  [start, end]: [number, number],
  skipSessionPk?: string,
) {
  return [...col.querySelectorAll<HTMLElement>(selector)].some((el) => {
    if (skipSessionPk !== undefined && el.dataset.sessionPk === skipSessionPk) return false;
    const blockStart = Number(el.dataset.startMinutes);
    const blockEnd = blockStart + Number(el.dataset.durationMinutes);
    return blockStart < end && start < blockEnd;
  });
}

function dropVerdict(cal: HTMLElement, col: HTMLElement, start: number, placement: Placement) {
  const range: [number, number] = [start, start + placement.duration];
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

function placementLabel(cal: HTMLElement, col: HTMLElement, start: number, placement: Placement) {
  const utcOffsetMinutes = eventUtcOffsetMinutes(cal);
  const times = `${formatHm(dateAt(cal, start), utcOffsetMinutes)} – ${formatHm(dateAt(cal, start + placement.duration), utcOffsetMinutes)}`;
  const verdict = dropVerdict(cal, col, start, placement);
  const reason = verdict ? grid().dataset[VERDICT_LABEL_KEYS[verdict]] : "";
  return { text: reason ? `${times} · ${reason}` : times, verdict };
}

function markFiltersInert(inert: boolean) {
  const bar = filterBar();
  if (!bar) return;
  bar.toggleAttribute("inert", inert);
  bar.classList.toggle("filter-bar-inert", inert);
}

function enterAssignMode(placement: Placement) {
  armed = placement;
  banner().classList.remove("hidden");
  markColumnsActive(placement);
  markFiltersInert(true);
  renderAvailabilityOverlays();
}

function exitAssignMode() {
  armed = null;
  banner().classList.add("hidden");
  markColumnsActive(null);
  markFiltersInert(false);
  clearAvailabilityOverlays();
  hideHoverPreview();
}

function placementFromAssignButton(btn: HTMLElement) {
  return {
    availability: parseAvailability(btn.dataset.assignAvailability),
    backUrl: btn.dataset.assignBackUrl ?? null,
    confirmed: btn.dataset.assignConfirmed === "true",
    duration: Number(btn.dataset.assignDuration) || 60,
    participantsLimit: Number(btn.dataset.assignParticipantsLimit) || 0,
    sessionPk: btn.dataset.assignSessionPk!,
  };
}

function placementFromDraggable(el: HTMLElement) {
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

function startMinutesAt(cal: HTMLElement, col: HTMLElement, clientY: number, grabPx = 0) {
  const slotMinutes = Number(cal.dataset.slotMinutes);
  const snapMinutes = Number(cal.dataset.snapMinutes) || slotMinutes;
  const pxPerSnap = snapMinutes * pxPerMinute(cal);
  const blockTopPx = clientY - grabPx - col.getBoundingClientRect().top - GRID_TOP_PX;
  return Math.max(0, Math.floor(blockTopPx / pxPerSnap) * snapMinutes);
}

function placeAt(placement: Placement, col: HTMLElement, clientY: number, grabPx = 0) {
  const cal = dayGridForColumn(col);
  if (!cal) return;
  const startDt = dateAt(cal, startMinutesAt(cal, col, clientY, grabPx));
  submitPlacement(placement, col.dataset.spacePk!, startDt);
}

function postPlacement(placement: Placement, spacePk: string, startDt: Date, onFail: () => void) {
  const endDt = new Date(startDt.getTime() + placement.duration * 60_000);
  const body = new FormData();
  body.append("session_pk", placement.sessionPk);
  body.append("space_pk", spacePk);
  body.append("start_time", startDt.toISOString());
  body.append("end_time", endDt.toISOString());
  body.append("csrfmiddlewaretoken", csrfToken());

  fetch(grid().dataset.assignUrl!, { body, method: "POST" })
    .then(async (resp) => {
      if (resp.ok) {
        document.body.dispatchEvent(new CustomEvent("timetableChanged"));
        if (placement.backUrl) {
          htmx.ajax("GET", placement.backUrl, { swap: "outerHTML", target: "#left-pane" });
        }
        return;
      }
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

function submitPlacement(placement: Placement, spacePk: string, startDt: Date) {
  const run = () => {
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

document.addEventListener("click", (e) => {
  const assignBtn = closestTarget(e, "[data-assign-session-pk]");
  if (assignBtn) {
    enterAssignMode(placementFromAssignButton(assignBtn));
    return;
  }

  if (armed && !closestTarget(e, ".timetable-session")) {
    const col = closestTarget(e, ".timetable-column.assign-mode-active");
    if (col) {
      const clientY = e instanceof MouseEvent ? e.clientY : col.getBoundingClientRect().top;
      placeAt(armed, col, clientY);
    }
  }
});

document.addEventListener("dragstart", (e) => {
  const el = closestTarget(e, '[draggable="true"][data-session-pk]');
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
  e.dataTransfer.setDragImage(blankDragImage, 0, 0);
  requestAnimationFrame(() => {
    if (dragging?.source === el) el.classList.add("is-drag-source");
  });
  markColumnsActive(null);
  renderAvailabilityOverlays();
});

document.addEventListener("dragover", (e) => {
  if (!dragging) return;
  const col = closestTarget(e, ".timetable-column");
  if (!col) {
    hideDragCard(dragging);
    return;
  }
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
  const cal = dayGridForColumn(col);
  if (cal) showDragCard(col, startMinutesAt(cal, col, e.clientY, dragging.grabPx), dragging, e);
});

document.addEventListener("drop", (e) => {
  if (!dragging) return;
  const col = closestTarget(e, ".timetable-column");
  if (col) {
    e.preventDefault();
    placeAt(dragging.placement, col, e.clientY, dragging.grabPx);
  }
  endDrag();
});

function endDrag() {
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

document.addEventListener("dragend", endDrag);

document.body.addEventListener("htmx:load", (evt) => {
  const el = eventDetail(evt)?.elt;
  if (!(el instanceof Element) || el.id !== "left-pane") return;
  exitAssignMode();
});

document.addEventListener("mousemove", (e) => {
  if (!armed) return;
  const col = closestTarget(e, ".timetable-column.assign-mode-active");
  if (!col) {
    hideHoverPreview();
    return;
  }

  const cal = dayGridForColumn(col);
  if (!cal) return;

  showHoverPreview(placementLabel(cal, col, startMinutesAt(cal, col, e.clientY), armed).text, e);
});

document.addEventListener("mouseleave", hideHoverPreview);

document.body.addEventListener("htmx:afterSwap", () => {
  if (armed) {
    banner().classList.remove("hidden");
    markColumnsActive(armed);
    markFiltersInert(true);
    renderAvailabilityOverlays();
  }
});

document.body.addEventListener("htmx:pushedIntoHistory", () => {
  const gridEl = grid();
  const hxGet = gridEl.getAttribute("hx-get") ?? "";
  const baseUrl = hxGet.split("?")[0];
  gridEl.setAttribute("hx-get", baseUrl + globalThis.location.search);
});

document.body.addEventListener("htmx:configRequest", (evt) => {
  const slider = evt.target;
  if (!(slider instanceof HTMLInputElement) || slider.dataset.roomPage === undefined) return;
  const pageUrl = new URL(globalThis.location.href);
  pageUrl.searchParams.set("room_page", slider.value);
  slider.setAttribute("hx-push-url", pageUrl.pathname + pageUrl.search);
});

document.addEventListener("click", (e) => {
  if (closestTarget(e, "#assign-mode-cancel")) {
    exitAssignMode();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && armed) {
    exitAssignMode();
  }
});

const COLUMN_WIDTH_KEY = "timetable.columnWidth";
const COLUMN_WIDTH_MIN = 80;
const COLUMN_WIDTH_MAX = 512;
const COLUMN_WIDTH_STEP = 16;
const GRIP_FALLBACK_PX = 14;
const COLUMN_WIDTH_KEY_STEPS = new Map([
  ["ArrowLeft", -COLUMN_WIDTH_STEP],
  ["ArrowRight", COLUMN_WIDTH_STEP],
]);

const resizer = () => document.querySelector<HTMLElement>(".timetable-column-resizer");

const roomCells = () => [...document.querySelectorAll<HTMLElement>(".timetable-room-cell")];

const clampColumnWidth = (px: number) =>
  Math.round(Math.min(COLUMN_WIDTH_MAX, Math.max(COLUMN_WIDTH_MIN, px)));

const renderedColumnWidth = () => roomCells()[0]?.getBoundingClientRect().width ?? COLUMN_WIDTH_MIN;

function storedColumnWidth() {
  const parsed = Number.parseFloat(localStorage.getItem(COLUMN_WIDTH_KEY) ?? "");
  return Number.isFinite(parsed) ? clampColumnWidth(parsed) : null;
}

const applyColumnWidth = (width: number) =>
  document.documentElement.style.setProperty("--timetable-column-width", `${width}px`);

function announceColumnWidth() {
  const handle = resizer();
  if (!handle) return;
  const now = Math.round(renderedColumnWidth());
  handle.tabIndex = 0;
  handle.setAttribute("aria-valuemin", String(COLUMN_WIDTH_MIN));
  handle.setAttribute("aria-valuemax", String(COLUMN_WIDTH_MAX));
  handle.setAttribute("aria-valuenow", String(now));
  handle.setAttribute("aria-valuetext", `${now} px`);
}

function commitColumnWidth(width: number) {
  applyColumnWidth(width);
  localStorage.setItem(COLUMN_WIDTH_KEY, String(width));
  announceColumnWidth();
}

function resetColumnWidth() {
  document.documentElement.style.removeProperty("--timetable-column-width");
  localStorage.removeItem(COLUMN_WIDTH_KEY);
  announceColumnWidth();
}

function grabbedCell(e: MouseEvent) {
  const cell = closestTarget(e, ".timetable-room-cell");
  if (!cell) return null;
  const grip = resizer()?.getBoundingClientRect().width || GRIP_FALLBACK_PX;
  return e.clientX >= cell.getBoundingClientRect().right - grip ? cell : null;
}

function columnWidthFromPointer(index: number, left: number, clientX: number) {
  return clampColumnWidth((clientX - left) / (index + 1));
}

document.addEventListener("pointerdown", (e) => {
  const cell = e.button === 0 ? grabbedCell(e) : null;
  if (!cell) return;
  e.preventDefault();

  const cells = roomCells();
  const index = cells.indexOf(cell);
  const [first] = cells;
  if (index === -1 || !first) return;

  const { left } = first.getBoundingClientRect();
  const grabOffset = e.clientX - cell.getBoundingClientRect().right;

  const { target } = e;
  if (!(target instanceof HTMLElement)) return;
  target.setPointerCapture(e.pointerId);
  cell.classList.add("is-resizing");
  document.documentElement.classList.add("timetable-resizing");

  let width = renderedColumnWidth();
  const onMove = (move: PointerEvent) => {
    width = columnWidthFromPointer(index, left, move.clientX - grabOffset);
    applyColumnWidth(width);
  };
  const onEnd = () => {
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

document.addEventListener("dblclick", (e) => {
  if (grabbedCell(e)) resetColumnWidth();
});

document.addEventListener("keydown", (e) => {
  if (!closestTarget(e, ".timetable-column-resizer")) return;

  const step = COLUMN_WIDTH_KEY_STEPS.get(e.key);
  if (step !== undefined) {
    e.preventDefault();
    commitColumnWidth(clampColumnWidth(renderedColumnWidth() + step));
  } else if (e.key === "Home") {
    e.preventDefault();
    commitColumnWidth(COLUMN_WIDTH_MIN);
  } else if (e.key === "End") {
    e.preventDefault();
    commitColumnWidth(COLUMN_WIDTH_MAX);
  }
});

document.body.addEventListener("htmx:load", announceColumnWidth);

const storedWidth = storedColumnWidth();
if (storedWidth !== null) applyColumnWidth(storedWidth);
announceColumnWidth();
