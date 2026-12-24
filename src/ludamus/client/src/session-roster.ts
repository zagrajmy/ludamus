import "@ui-sdk/web/popover";

import { numberWaitingPositions } from "./waiting-positions";
import { eventDetail } from "./dom";

type RosterStatus = "" | "confirmed" | "waiting";

interface RosterState {
  enrolled: number;
  limit: string;
  status: RosterStatus;
  waiting: number;
}

interface RosterSync {
  enrolled: number;
  limit: number;
  session: number;
  status: string;
  waiting: number;
}

interface RosterRequest {
  action: string;
  session: string;
}

const ACTION_STATUS = new Map<string, RosterStatus>([
  ["cancel", ""],
  ["enroll", "confirmed"],
  ["waitlist", "waiting"],
]);

const STACK_CAP = 4;

interface Placement {
  list: Element;
  next: Node | null;
  row: Element;
}

interface Pending {
  panel: Placement | null;
  stack: Placement | null;
  state: RosterState;
}

const STACK_SELF = "[data-roster-stack] > [data-roster-self]";
const PANEL_SELF = "[data-roster-list] > [data-roster-self]";

const pending = new Map<string, Pending>();

const inFlight = new WeakMap<object, string>();

const panelFor = (session: string) =>
  document.querySelector<HTMLElement>(`[data-roster="${session}"]`);

const toStatus = (value: string | undefined) => {
  const status: RosterStatus = value === "confirmed" || value === "waiting" ? value : "";
  return status;
};

const seated = (status: RosterStatus) => (status === "confirmed" ? 1 : 0);

const queued = (status: RosterStatus) => (status === "waiting" ? 1 : 0);

const selfStatus = (root: HTMLElement) => toStatus(root.dataset.rosterStatus);

const readState = (root: HTMLElement) => ({
  enrolled: Number(root.dataset.rosterEnrolled),
  limit: root.querySelector("[data-roster-limit]")?.textContent ?? "",
  status: selfStatus(root),
  waiting: Number(root.dataset.rosterWaiting),
});

const predict = (before: RosterState, action: string) => {
  const status = ACTION_STATUS.get(action) ?? before.status;
  return {
    enrolled: Math.max(0, before.enrolled - seated(before.status) + seated(status)),
    limit: before.limit,
    status,
    waiting: Math.max(0, before.waiting - queued(before.status) + queued(status)),
  };
};

const placementOf = (root: HTMLElement, selector: string) => {
  const row = root.querySelector(selector);
  const list = row?.parentElement;
  return row && list ? { list, next: row.nextSibling, row } : null;
};

const addFromTemplate = (root: HTMLElement, kind: string, listSelector: string) => {
  const template = root.querySelector<HTMLTemplateElement>(
    `template[data-roster-self-template][data-roster-kind="${kind}"]`,
  );
  const list = root.querySelector(listSelector);
  if (template && list) list.append(template.content.cloneNode(true));
};

interface PutSelf {
  kind: string;
  listSelector: string;
  placement: Placement | null;
  room: () => boolean;
  selector: string;
  show: boolean;
}

const clearMatching = (root: HTMLElement, selector: string) => {
  for (const row of root.querySelectorAll(selector)) row.remove();
};

const putSelf = (root: HTMLElement, spec: PutSelf) => {
  clearMatching(root, spec.selector);
  if (!spec.show) return;
  if (spec.placement) {
    spec.placement.list.insertBefore(spec.placement.row, spec.placement.next);
    return;
  }
  if (spec.room()) addFromTemplate(root, spec.kind, spec.listSelector);
};

const showStackSelf = (root: HTMLElement, status: RosterStatus, saved?: Pending) => {
  putSelf(root, {
    kind: "stack",
    listSelector: "[data-roster-stack]",
    placement: saved?.state.status === "confirmed" ? saved.stack : null,
    room: () => {
      const stack = root.querySelector("[data-roster-stack]");
      return Boolean(stack && stack.childElementCount < STACK_CAP);
    },
    selector: STACK_SELF,
    show: status === "confirmed",
  });
};

const showPanelSelf = (root: HTMLElement, status: RosterStatus, saved?: Pending) => {
  putSelf(root, {
    kind: status,
    listSelector: `[data-roster-group="${status}"] [data-roster-list]`,
    placement: saved?.state.status === status ? saved.panel : null,
    room: () => true,
    selector: PANEL_SELF,
    show: Boolean(status),
  });
};

const setHidden = (root: ParentNode, selector: string, hidden: boolean) => {
  const element = root.querySelector<HTMLElement>(selector);
  if (element) element.hidden = hidden;
};

const setText = (root: ParentNode, selector: string, text: string) => {
  for (const element of root.querySelectorAll(selector)) {
    element.textContent = text;
  }
};

const hiddenWhen = ({ enrolled, waiting }: RosterState) =>
  new Map([
    ["[data-roster-empty-icon]", enrolled > 0],
    ["[data-roster-stack]", enrolled === 0],
    ["[data-roster-waiting-block]", waiting === 0],
    ['[data-roster-empty="all"]', waiting > 0 || enrolled > 0],
    ['[data-roster-group="confirmed"]', enrolled === 0],
    ['[data-roster-group="waiting"]', waiting === 0],
  ]);

const render = (root: HTMLElement, state: RosterState, saved?: Pending) => {
  showStackSelf(root, state.status, saved);
  showPanelSelf(root, state.status, saved);
  root.dataset.rosterEnrolled = String(state.enrolled);
  root.dataset.rosterWaiting = String(state.waiting);
  root.dataset.rosterStatus = state.status;
  setText(root, "[data-roster-count]", String(state.enrolled));
  setText(root, "[data-roster-limit]", state.limit);
  setText(root, "[data-roster-waiting-count]", String(state.waiting));
  for (const [selector, hidden] of hiddenWhen(state)) setHidden(root, selector, hidden);
  numberWaitingPositions(root);
};

const eventForm = (e: Event) => {
  const elt = eventDetail(e)?.elt;
  return elt instanceof HTMLFormElement ? elt : null;
};

const rosterRequest = (e: Event) => {
  const { rosterAction = "", rosterSession = "" } = eventForm(e)?.dataset ?? {};
  return rosterSession ? { action: rosterAction, session: rosterSession } : null;
};

const requestRoot = (request: RosterRequest | null) => (request ? panelFor(request.session) : null);

const requestXhr = (e: Event) => {
  const xhr: XMLHttpRequest | undefined = eventDetail(e)?.xhr;
  return xhr;
};

const track = (e: Event, session: string) => {
  const xhr = requestXhr(e);
  if (xhr) inFlight.set(xhr, session);
};

const remember = (session: string, root: HTMLElement) => {
  if (pending.has(session)) return;
  pending.set(session, {
    panel: placementOf(root, PANEL_SELF),
    stack: placementOf(root, STACK_SELF),
    state: readState(root),
  });
};

const restore = (session: string) => {
  const saved = pending.get(session);
  const root = panelFor(session);
  pending.delete(session);
  if (saved && root) render(root, saved.state, saved);
};

document.body.addEventListener("htmx:beforeRequest", (e) => {
  const request = rosterRequest(e);
  const root = requestRoot(request);
  if (!request || !root) return;
  track(e, request.session);
  remember(request.session, root);
  render(root, predict(readState(root), request.action));
});

document.body.addEventListener("roster-sync", (e) => {
  const sync: RosterSync = eventDetail(e);
  const session = String(sync.session);
  const saved = pending.get(session);
  pending.delete(session);
  const root = panelFor(session);
  if (!root) return;
  const state = {
    enrolled: sync.enrolled,
    limit: String(sync.limit),
    status: toStatus(sync.status),
    waiting: sync.waiting,
  };
  render(root, state, saved);
});

document.body.addEventListener("htmx:afterRequest", (e) => {
  const xhr = requestXhr(e);
  const session = xhr && inFlight.get(xhr);
  if (session) restore(session);
});

numberWaitingPositions(document);
