import {
  createChange,
  createReorder,
  definePrimitive,
  type ReorderDraft,
  type ReorderMessage,
  reorderMessage,
} from "@ui-sdk/core";
import { createParts, wrappedButton } from "@ui-sdk/web";

import { postJson } from "./post-json";
import { eventDetail } from "./dom";

const FOCUS_AFTER_RELOAD = "space-tree-focus";

type SpaceListOptions = {
  defaultValue?: string[];
  nested?: boolean;
  onLift?: (key: string) => void;
  onValueChange?: (value: string[]) => void;
};

type SpaceListState = { moving: ReorderDraft | null; value: string[] };

const rootList = () => document.getElementById("space-root-list");
const rootDropTarget = () => document.getElementById("space-root-drop-target");

const MESSAGE_KEYS = {
  cancel: "messageCancel",
  drop: "messageDrop",
  grab: "messageGrab",
  move: "messageMove",
} as const satisfies Record<ReorderMessage["type"], string>;

const templateFor = (type: ReorderMessage["type"]) => rootList()?.dataset[MESSAGE_KEYS[type]];

const translated = (message: ReorderMessage) => {
  const template = templateFor(message.type);
  if (!template) return reorderMessage(message);
  const tokens = new Map([
    ["label", message.label],
    ["position", String(message.position)],
    ["total", String(message.total)],
  ]);
  return template.replaceAll(
    /\{(label|position|total)\}/g,
    (_, token: string) => tokens.get(token) ?? "",
  );
};

const isOver = (target: HTMLElement, event: PointerEvent) => {
  const box = target.getBoundingClientRect();
  return (
    event.clientX >= box.left &&
    event.clientX <= box.right &&
    event.clientY >= box.top &&
    event.clientY <= box.bottom
  );
};

const forPointer =
  (pointerId: number, handler: (event: PointerEvent) => void) => (event: PointerEvent) => {
    if (event.pointerId === pointerId) handler(event);
  };

let pressedHandle: HTMLElement | null = null;

const rowsByKey = (list: Element) => {
  const rows = new Map<string, HTMLElement>();
  for (const child of list.children) {
    const key = child.getAttribute("value");
    if (key !== null && child instanceof HTMLElement) rows.set(key, child);
  }
  return rows;
};

const arrangeAround = ({
  anchor,
  list,
  rows,
}: {
  anchor: HTMLElement | undefined;
  list: Element;
  rows: HTMLElement[];
}) => {
  let passedAnchor = anchor === undefined;
  for (const row of rows) {
    if (row === anchor) passedAnchor = true;
    else if (passedAnchor) list.append(row);
    else anchor?.before(row);
  }
};

const spaceList = definePrimitive({
  api: (context) => {
    const change = createChange(context);
    const reorder = createReorder(context, {
      draft: "moving",
      key: "value",
      label: (key) => context.props<{ label?: string }>("item", key)?.label,
      message: translated,
      set: (value, details) => change("value", value, details),
      slot: "item",
    });

    let stopWatching: (() => void) | null = null;
    context.onDestroy(() => stopWatching?.());
    const watchRootDrop = (key: string, pointerId: number) => {
      const target = rootDropTarget();
      if (!target || !context.options().nested || context.store.get().moving) return;
      stopWatching?.();
      const dragging = () => {
        const { moving } = context.store.get();
        return moving?.pointer === true && moving.key === key;
      };
      const stop = () => {
        globalThis.removeEventListener("pointermove", move);
        globalThis.removeEventListener("pointerup", up, true);
        globalThis.removeEventListener("pointercancel", cancel, true);
        delete target.dataset.armed;
        delete target.dataset.over;
      };
      const cancel = forPointer(pointerId, stop);
      const move = forPointer(pointerId, (event) => {
        target.toggleAttribute("data-armed", dragging());
        target.toggleAttribute("data-over", dragging() && isOver(target, event));
      });
      const up = forPointer(pointerId, (event) => {
        const lifted = dragging() && isOver(target, event);
        stop();
        if (!lifted) return;
        reorder.cancel();
        context.options().onLift?.(key);
      });
      globalThis.addEventListener("pointermove", move);
      globalThis.addEventListener("pointerup", up, true);
      globalThis.addEventListener("pointercancel", cancel, true);
      stopWatching = stop;
    };

    return {
      lift: (key: string) => context.options().onLift?.(key),
      nested: () => context.options().nested === true,
      reorder,
      watchRootDrop,
    };
  },
  name: "space-list",
  options: {
    defaultValue: "list",
    nested: "boolean",
    onLift: "callback",
    onValueChange: "callback",
  },
  slots: (slot) => ({
    handle: slot<{ value: string }>({
      on: {
        keydown: (event, { api, key, store }) => {
          const moving = store.get().moving !== null;
          if (event.key === "Enter" && !moving) return;
          if (event.key === "ArrowLeft" && !moving && api.nested()) {
            event.preventDefault();
            api.lift(key);
            return;
          }
          api.reorder.keydown(event, key);
        },
        pointerdown: (event, { api, el, key }) => {
          pressedHandle = el ?? null;
          api.watchRootDrop(key, event.pointerId);
          api.reorder.pointerdown(event, key);
        },
      },
      props: { value: { from: "item", kind: "key", required: true } },
    }),
    item: slot<{ label?: string; value: string }>({
      attrs: (state, { api, key }) => ({
        "data-dragging": api.reorder.dragging(state, key) ? "" : undefined,
        "data-grabbed": api.reorder.moving(state, key) ? "" : undefined,
      }),
      bind: (el, part) => part.api.reorder.bind(el, part),
      props: { label: "string", value: "key" },
    }),
    root: slot({
      bind: (el, part) =>
        part.store.subscribe(() => {
          const state = part.store.get();
          const order = part.api.reorder.order(state);
          const rows = rowsByKey(el);
          if ([...rows.keys()].join(",") === order.join(",")) return;
          const anchorKey =
            state.moving?.key ??
            order.find((key) => rows.get(key)?.contains(document.activeElement));
          arrangeAround({
            anchor: anchorKey === undefined ? undefined : rows.get(anchorKey),
            list: el,
            rows: order.flatMap((key) => rows.get(key) ?? []),
          });
        }),
    }),
  }),
  state: (options: SpaceListOptions) => {
    const state: SpaceListState = { moving: null, value: options.defaultValue ?? [] };
    return state;
  },
});

createParts(spaceList, {
  handle: { display: "contents", tag: "space-list-handle", target: wrappedButton },
  item: { tag: "space-list-item" },
  root: { tag: "space-list" },
});

const saveOrder = async (list: HTMLElement, order: string[]) => {
  const root = rootList();
  if (!root) return;
  const parentPk = list.dataset.parentPk ?? "";
  await postJson({
    body: {
      parent_pk: parentPk === "" ? null : Number.parseInt(parentPk, 10),
      space_ids: order.map((pk) => Number.parseInt(pk, 10)),
    },
    csrfFrom: root,
    failure: root.dataset.reorderError ?? "",
    url: root.dataset.reorderUrl ?? "",
  });
};

const rememberFocus = (spaceId: string) => {
  try {
    sessionStorage.setItem(FOCUS_AFTER_RELOAD, spaceId);
  } catch (error) {
    console.warn("Space tree: focus will not follow the moved space.", error);
  }
};

const moveToRoot = async (spaceId: string) => {
  const root = rootList();
  if (!root) return;
  const moved = await postJson({
    body: { space_id: Number.parseInt(spaceId, 10) },
    csrfFrom: root,
    failure: root.dataset.moveError ?? "",
    url: root.dataset.moveToRootUrl ?? "",
  });
  if (!moved) return;
  rememberFocus(spaceId);
  globalThis.location.reload();
};

const toggleChildren = (disclosure: HTMLButtonElement) => {
  const children = document.getElementById(disclosure.getAttribute("aria-controls") ?? "");
  if (!children) return;
  children.hidden = !children.hidden;
  disclosure.setAttribute("aria-expanded", String(!children.hidden));
};

const pressedDisclosure = (handle: HTMLElement | null, target: Element) => {
  if (!(handle instanceof HTMLButtonElement)) return null;
  if (handle.closest("space-list-item") !== target) return null;
  return Object.hasOwn(handle.dataset, "spaceDisclosure") ? handle : null;
};

const branchDisclosureAt = (target: Element, event: Event) => {
  const branch = target.closest<HTMLElement>("[data-space-branch-disclosure]");
  if (!branch || !(event instanceof MouseEvent)) return null;
  const { left } = branch.getBoundingClientRect();
  if (event.clientX < left || event.clientX > left + 16) return null;
  return document.querySelector<HTMLButtonElement>(
    `[data-space-disclosure][aria-controls="${branch.id}"]`,
  );
};

const clickedDisclosure = (event: MouseEvent, target: Element, handle: HTMLElement | null) =>
  target.closest<HTMLButtonElement>("[data-space-disclosure]") ??
  pressedDisclosure(handle, target) ??
  branchDisclosureAt(target, event);

const takeFocusAfterReload = () => {
  try {
    const focusId = sessionStorage.getItem(FOCUS_AFTER_RELOAD);
    sessionStorage.removeItem(FOCUS_AFTER_RELOAD);
    return focusId;
  } catch (error) {
    console.warn("Space tree: could not restore focus after a move.", error);
    return null;
  }
};

const root = rootList();
if (root) {
  for (const list of [root, ...root.querySelectorAll<HTMLElement>("space-list")]) {
    list.addEventListener("valuechange", (event) => {
      void saveOrder(list, eventDetail(event).value);
    });
    list.addEventListener("lift", (event) => {
      void moveToRoot(eventDetail(event).value);
    });
  }
  root.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const handle = pressedHandle;
    pressedHandle = null;
    const disclosure = clickedDisclosure(event, event.target, handle);
    if (disclosure) toggleChildren(disclosure);
  });

  const focusId = takeFocusAfterReload();
  if (focusId) {
    root
      .querySelector<HTMLElement>(`[data-space-id="${CSS.escape(focusId)}"] [data-drag-handle]`)
      ?.focus();
  }
}
