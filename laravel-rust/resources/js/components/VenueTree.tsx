import { router, usePage } from "@inertiajs/react";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { VenueNode } from "../generated/VenueNode";

import { translator } from "../i18n";

/** Django's `space-tree.ts`: every sibling list reorders by its rows' handles, with the
 * pointer or with Space and the arrows, and is saved as a whole; a nested row lifted by
 * Left Arrow, or dropped on the box above the tree, moves to the top level. */

type T = ReturnType<typeof translator>;

type MessageType = "grab" | "move" | "drop" | "cancel";

const MESSAGES: Record<MessageType, string> = {
  grab: "Picked up {label}. Position {position} of {total}.",
  move: "{label}, position {position} of {total}.",
  drop: "Dropped {label} at position {position} of {total}.",
  cancel: "Move cancelled. {label} is back at position {position} of {total}.",
};

// NOTE: a press that moves less than this stays a click, which folds a branch.
const DRAG_THRESHOLD = 4;

export const ROOT_DROP_TARGET = "space-root-drop-target";

export type TreeApi = {
  t: T;
  announce: (text: string) => void;
  save: (parent: number | null, order: number[]) => void;
  lift: (id: number) => void;
  armDropTarget: (armed: boolean, over: boolean) => void;
};

/** What a row's handle and its list item take from the list they belong to. */
export type RowHandle = {
  grabbed: boolean;
  dragging: boolean;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onKeyUp: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
};

type Draft = { key: number; order: number[]; pointer: boolean };

type Press = {
  key: number;
  pointerId: number;
  x: number;
  y: number;
  started: boolean;
  middles: Map<number, number>;
};

function message(api: TreeApi, type: MessageType, label: string, order: number[], key: number) {
  return api.t
    .t(MESSAGES[type])
    .replace("{label}", label)
    .replace("{position}", String(order.indexOf(key) + 1))
    .replace("{total}", String(order.length));
}

function moved(order: number[], key: number, index: number): number[] {
  const rest = order.filter((id) => id !== key);
  const at = Math.max(0, Math.min(index, rest.length));
  return [...rest.slice(0, at), key, ...rest.slice(at)];
}

function isOver(element: Element | null, x: number, y: number): boolean {
  if (element === null) return false;
  const box = element.getBoundingClientRect();
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

// NOTE: the click that ends a drag lands on whatever is under the pointer; it must not
// fold a branch there.
function swallowNextClick() {
  const swallow = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
  };
  globalThis.addEventListener("click", swallow, { capture: true, once: true });
  globalThis.setTimeout(() => globalThis.removeEventListener("click", swallow, true), 0);
}

function handleOf(list: HTMLElement | null, key: number): HTMLElement | null {
  return (
    list?.querySelector<HTMLElement>(`:scope > [data-space-id="${key}"] [data-drag-handle]`) ?? null
  );
}

export function SiblingList({
  api,
  parent,
  nodes,
  id,
  hidden,
  className,
  onBranchClick,
  render,
}: {
  api: TreeApi;
  parent: number | null;
  nodes: VenueNode[];
  id: string;
  hidden?: boolean;
  className: string;
  onBranchClick?: () => void;
  render: (node: VenueNode, handle: RowHandle) => ReactNode;
}) {
  const [order, setOrder] = useState(() => nodes.map((node) => node.id));
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const focusKey = useRef<number | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const nested = parent !== null;
  const names = new Map(nodes.map((node) => [node.id, node]));

  useEffect(() => {
    setOrder(nodes.map((node) => node.id));
  }, [nodes]);

  // SAFETY: React moves rows in the DOM as the order changes, which takes focus from the
  // handle being moved; it goes back to that handle.
  useLayoutEffect(() => {
    const key = focusKey.current;
    if (key === null) return;
    const handle = handleOf(list.current, key);
    if (handle !== null && document.activeElement !== handle) handle.focus();
    if (draftRef.current === null) focusKey.current = null;
  });

  const update = (next: Draft | null) => {
    draftRef.current = next;
    setDraft(next);
  };
  const label = (key: number) => names.get(key)?.name ?? "";
  const say = (type: MessageType, current: number[], key: number) =>
    api.announce(message(api, type, label(key), current, key));

  const drop = (current: Draft) => {
    update(null);
    const changed = current.order.join(",") !== order.join(",");
    if (changed) {
      setOrder(current.order);
      api.save(parent, current.order);
    }
    return changed;
  };

  const onKeyDown = (key: number) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const current = draftRef.current;
    if (current === null) {
      if (event.key === " ") {
        event.preventDefault();
        focusKey.current = key;
        const next = { key, order: [...order], pointer: false };
        update(next);
        say("grab", next.order, key);
      } else if (event.key === "ArrowLeft" && nested) {
        event.preventDefault();
        api.lift(key);
      }
      return;
    }
    if (current.key !== key || current.pointer) return;
    const at = current.order.indexOf(key);
    const steps: Record<string, number> = {
      ArrowUp: at - 1,
      ArrowDown: at + 1,
      Home: 0,
      End: current.order.length - 1,
    };
    if (event.key in steps) {
      event.preventDefault();
      const next = { ...current, order: moved(current.order, key, steps[event.key]) };
      update(next);
      say("move", next.order, key);
    } else if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      drop(current);
      say("drop", current.order, key);
    } else if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      update(null);
      say("cancel", order, key);
    } else {
      event.preventDefault();
    }
  };

  // NOTE: a button clicks when Space comes up; that click would fold the branch.
  const onKeyUp = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === " ") event.preventDefault();
  };

  const onPointerDown = (key: number) => (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || draftRef.current !== null) return;
    const middles = new Map<number, number>();
    for (const row of list.current?.children ?? []) {
      const box = row.firstElementChild?.getBoundingClientRect();
      const rowKey = Number(row.getAttribute("data-space-id"));
      if (box !== undefined) middles.set(rowKey, box.top + box.height / 2);
    }
    const press: Press = {
      key,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      started: false,
      middles,
    };
    const target = () => document.getElementById(ROOT_DROP_TARGET);
    const place = (x: number, y: number) => {
      const above = order.filter((other) => other !== key && (middles.get(other) ?? 0) < y);
      const next = { key, order: moved(order, key, above.length), pointer: true };
      update(next);
      if (nested) api.armDropTarget(true, isOver(target(), x, y));
    };
    const move = (moveEvent: globalThis.PointerEvent) => {
      if (moveEvent.pointerId !== press.pointerId) return;
      const distance = Math.hypot(moveEvent.clientX - press.x, moveEvent.clientY - press.y);
      if (!press.started && distance < DRAG_THRESHOLD) return;
      press.started = true;
      place(moveEvent.clientX, moveEvent.clientY);
    };
    const stop = () => {
      globalThis.removeEventListener("pointermove", move);
      globalThis.removeEventListener("pointerup", up);
      globalThis.removeEventListener("pointercancel", cancel);
      api.armDropTarget(false, false);
    };
    const cancel = (cancelEvent: globalThis.PointerEvent) => {
      if (cancelEvent.pointerId !== press.pointerId) return;
      stop();
      update(null);
    };
    const up = (upEvent: globalThis.PointerEvent) => {
      if (upEvent.pointerId !== press.pointerId) return;
      stop();
      if (!press.started) return;
      swallowNextClick();
      if (nested && isOver(target(), upEvent.clientX, upEvent.clientY)) {
        update(null);
        api.lift(key);
        return;
      }
      place(upEvent.clientX, upEvent.clientY);
      const current = draftRef.current;
      if (current !== null) drop(current);
    };
    globalThis.addEventListener("pointermove", move);
    globalThis.addEventListener("pointerup", up);
    globalThis.addEventListener("pointercancel", cancel);
  };

  const shown = draft?.order ?? order;
  return (
    <ul
      id={id}
      ref={list}
      role="list"
      hidden={hidden}
      className={className}
      onClick={(event) => {
        // The branch's guide line, the list's first 16px, folds the branch.
        if (onBranchClick === undefined || event.target !== event.currentTarget) return;
        const { left } = event.currentTarget.getBoundingClientRect();
        if (event.clientX - left > 16) return;
        event.stopPropagation();
        onBranchClick();
      }}
    >
      {shown.flatMap((key) => {
        const node = names.get(key);
        if (node === undefined) return [];
        return [
          render(node, {
            grabbed: draft?.key === key,
            dragging: draft?.key === key && draft.pointer,
            onKeyDown: onKeyDown(key),
            onKeyUp,
            onPointerDown: onPointerDown(key),
          }),
        ];
      })}
    </ul>
  );
}

/** The announcer, the saving and the lifting every list of one tree shares. */
export function useTreeApi(t: T, base: string) {
  const token = (usePage().props.csrfToken ?? "") as string;
  const [announcement, setAnnouncement] = useState("");
  const [dropTarget, setDropTarget] = useState({ armed: false, over: false });
  const post = useCallback(
    async (url: string, body: object) => {
      try {
        const response = await fetch(url, {
          method: "POST",
          credentials: "same-origin",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-CSRFToken": token,
          },
          body: JSON.stringify(body),
        });
        return response.ok;
      } catch (error) {
        console.warn("Venue tree: the request did not reach the server.", error);
        return false;
      }
    },
    [token],
  );
  const api = useMemo<TreeApi>(
    () => ({
      t,
      announce: setAnnouncement,
      save: (parent, order) => {
        void post(`${base}/do/reorder`, { parent_pk: parent, space_ids: order }).then((saved) => {
          if (!saved) {
            setAnnouncement(
              t.t("Could not save the new order. Reload the page to see the saved one."),
            );
          }
        });
      },
      lift: (id) => {
        void post(`${base}/do/move-to-root`, { space_id: id }).then((moved) => {
          if (!moved) {
            setAnnouncement(t.t("Could not move the space to the top level."));
            return;
          }
          router.reload({
            onFinish: () =>
              globalThis.requestAnimationFrame(() =>
                document
                  .querySelector<HTMLElement>(`[data-space-id="${id}"] [data-drag-handle]`)
                  ?.focus(),
              ),
          });
        });
      },
      armDropTarget: (armed, over) =>
        setDropTarget((current) =>
          current.armed === armed && current.over === over ? current : { armed, over },
        ),
    }),
    [base, post, t],
  );
  return { api, announcement, dropTarget };
}
