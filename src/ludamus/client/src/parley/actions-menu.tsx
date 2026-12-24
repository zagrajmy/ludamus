import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Icon, type IconName } from "./icons";
import { targetsInside } from "../dom";

type PaletteOption = { checked: boolean; label: string; onSelect: () => void; symbol: string };

export type MenuEntry =
  | { heading: string }
  | { icon: IconName; label: string; onSelect: () => void; tone?: "danger" }
  | {
      label: string;
      more: { label: string; onSelect: (trigger: HTMLElement) => void };
      options: PaletteOption[];
    };

const ITEMS = "[role=menuitem], [role=menuitemcheckbox]";

const MENU_GAP = 4;
const EDGE = 8;

export function ActionsMenu({
  align,
  entries,
  label,
}: {
  align: "end" | "start";
  entries: MenuEntry[];
  label: string;
}) {
  const [host, setHost] = useState<Element | null>(null);
  const open = host !== null;
  const [position, setPosition] = useState<{
    left: number;
    maxHeight: number;
    top: number;
  } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const placedTop = useRef(0);
  const items = () => [...menu.current!.querySelectorAll<HTMLElement>(ITEMS)];
  const [active, setActive] = useState<string | null>(null);
  const first = entries.flatMap((entry) =>
    "heading" in entry
      ? []
      : "options" in entry
        ? [...entry.options.map((option) => option.symbol), entry.more.label]
        : [entry.label],
  )[0];
  const roving = (key: string) => ({
    onFocus: () => setActive(key),
    tabIndex: (active ?? first) === key ? 0 : -1,
  });

  const close = (refocus: boolean) => {
    setHost(null);
    setPosition(null);
    if (refocus) trigger.current!.focus();
  };

  useLayoutEffect(() => {
    if (!open) return;
    const anchor = trigger.current!.getBoundingClientRect();
    placedTop.current = anchor.top;
    const { offsetHeight: height, offsetWidth: width } = menu.current!;
    const box = trigger.current!.closest("[data-menu-bounds]")!.getBoundingClientRect();
    const below = box.bottom - EDGE - (anchor.bottom + MENU_GAP);
    const above = anchor.top - MENU_GAP - (box.top + EDGE);
    const down = height <= below || (height > above && below >= above);
    const maxHeight = Math.max(0, down ? below : above);
    const shown = Math.min(height, maxHeight);
    const left = align === "end" ? anchor.right - width : anchor.left;
    setPosition({
      left: Math.max(box.left + EDGE, Math.min(left, box.right - EDGE - width)),
      maxHeight,
      top: down ? anchor.bottom + MENU_GAP : anchor.top - MENU_GAP - shown,
    });
  }, [align, open]);

  const placed = position !== null;
  useEffect(() => {
    if (placed) items()[0]!.focus();
  }, [placed]);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!targetsInside(event, menu.current!) && !targetsInside(event, trigger.current!))
        close(false);
    };
    const thread = trigger.current!.closest("[data-menu-scroller]")!;
    const moved = () => close(false);
    const scrolled = () => {
      if (Math.abs(trigger.current!.getBoundingClientRect().top - placedTop.current) > 0.5)
        close(false);
    };
    document.addEventListener("pointerdown", dismiss);
    thread.addEventListener("scroll", scrolled);
    addEventListener("resize", moved);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      thread.removeEventListener("scroll", scrolled);
      removeEventListener("resize", moved);
    };
  }, [open]);

  const keydown = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = items();
    const { activeElement } = document;
    const at = activeElement instanceof HTMLElement ? all.indexOf(activeElement) : -1;
    const move = (index: number) => all[(index + all.length) % all.length]!.focus();
    if (event.key === "ArrowDown" || event.key === "ArrowRight") move(at + 1);
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft") move(at - 1);
    else if (event.key === "Home") move(0);
    else if (event.key === "End") move(all.length - 1);
    else if (event.key === "Tab") close(false);
    else if (event.key === "Escape") {
      event.stopPropagation();
      close(true);
    } else return;
    if (event.key !== "Tab") event.preventDefault();
  };

  return (
    <>
      <button
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={label}
        className={`grid size-8 shrink-0 place-items-center rounded-full text-foreground-muted transition-opacity duration-150 group-focus-within/message:opacity-100 group-hover/message:opacity-100 hover:bg-bg-tertiary hover:text-foreground focus-visible:outline-2 focus-visible:outline-border-focus pointer-coarse:opacity-100 ${open ? "bg-bg-tertiary opacity-100" : "opacity-0"}`}
        onClick={({ currentTarget }) =>
          open
            ? close(false)
            : setHost(currentTarget.closest("[data-parley-root]") ?? document.body)
        }
        ref={trigger}
        type="button"
      >
        <Icon className="size-5" name="More" />
      </button>
      {host !== null &&
        createPortal(
          <div
            aria-label={label}
            className="parley-menu fixed z-60 min-w-56 rounded-xl border border-border bg-bg-secondary p-1 text-sm text-foreground shadow-lg"
            onKeyDown={keydown}
            ref={menu}
            role="menu"
            style={
              position === null
                ? { left: 0, top: 0, visibility: "hidden" }
                : { ...position, overflowY: "auto" }
            }
            tabIndex={-1}
          >
            {entries.map((entry) =>
              "heading" in entry ? (
                <p
                  className="mt-1 border-t border-border px-3 pt-2 pb-1 text-xs font-medium text-foreground-muted"
                  key={entry.heading}
                  role="presentation"
                >
                  {entry.heading}
                </p>
              ) : "options" in entry ? (
                <div
                  aria-label={entry.label}
                  className="mb-1 flex justify-between border-b border-border pb-1"
                  key={entry.label}
                  role="group"
                >
                  {entry.options.map((option) => (
                    <button
                      aria-checked={option.checked}
                      aria-label={option.label}
                      className={`grid size-8 place-items-center rounded-full text-base leading-none outline-none hover:bg-bg-tertiary focus-visible:bg-bg-tertiary focus-visible:ring-2 focus-visible:ring-border-focus ${option.checked ? "bg-primary-light ring-1 ring-primary" : ""}`}
                      key={option.symbol}
                      onClick={() => {
                        close(true);
                        option.onSelect();
                      }}
                      role="menuitemcheckbox"
                      {...roving(option.symbol)}
                      type="button"
                    >
                      {option.symbol}
                    </button>
                  ))}
                  <button
                    aria-label={entry.more.label}
                    className="grid size-8 place-items-center rounded-full text-base leading-none text-foreground-muted outline-none hover:bg-bg-tertiary focus-visible:bg-bg-tertiary focus-visible:ring-2 focus-visible:ring-border-focus"
                    onClick={() => {
                      close(true);
                      entry.more.onSelect(trigger.current!);
                    }}
                    role="menuitem"
                    {...roving(entry.more.label)}
                    type="button"
                  >
                    +
                  </button>
                </div>
              ) : (
                <button
                  className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left outline-none hover:bg-bg-tertiary focus-visible:bg-bg-tertiary ${entry.tone === "danger" ? "text-danger-text" : ""}`}
                  key={entry.label}
                  onClick={() => {
                    close(true);
                    entry.onSelect();
                  }}
                  role="menuitem"
                  {...roving(entry.label)}
                  type="button"
                >
                  <Icon
                    className={`size-4 ${entry.tone === "danger" ? "" : "text-foreground-muted"}`}
                    name={entry.icon}
                  />
                  {entry.label}
                </button>
              ),
            )}
          </div>,
          host,
        )}
    </>
  );
}
