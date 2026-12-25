import {
  type KeyboardEvent,
  type PointerEvent,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import type { Option } from "./filtering";

import { useT } from "../../i18n";
import { Pressable } from "../../tessera/Button";
import { Input } from "../../tessera/Input";
import { Icon } from "../Icon";
import { checkMini, chevronUpDownMini } from "../icons";
import { normalizeText } from "./schedule";

// Django's tessera combobox (components/combobox.html and combobox.ts): a
// multiple-choice ARIA combobox with list autocomplete. DOM focus stays on
// the input and aria-activedescendant names the active row.

const VISIBLE_ROWS = 6;
const ROW_HEIGHT = 36;
const GAP = 4;
const TAP_SLOP_PX = 10;

const focusCostsScreen = () => globalThis.matchMedia?.("(pointer: coarse)").matches === true;

type Press = { pointerId: number; value: string; x: number; y: number };

export function Combobox({
  id,
  labelId,
  options,
  values,
  onChange,
  placeholder,
  emptyText,
  toggleLabel,
}: {
  id: string;
  labelId: string;
  options: Option[];
  values: string[];
  onChange: (values: string[]) => void;
  placeholder: string;
  emptyText?: string;
  toggleLabel?: string;
}) {
  const { t } = useT();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const pressed = useRef<Press | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(-1);

  const [firstVisible, setFirstVisible] = useState(0);
  const [rowHeight, setRowHeight] = useState(ROW_HEIGHT);

  const labels = useMemo(
    () => new Map(options.map((option) => [option.value, option.label])),
    [options],
  );
  const selectedLabel = values
    .map((value) => labels.get(value) ?? "")
    .filter(Boolean)
    .join(", ");
  const needle = normalizeText((query ?? "").trim());
  // Keep each option in its original group when narrowing and widening the
  // list, so matching rows retain their keys and DOM nodes across searches.
  const { groups, shown } = useMemo(() => {
    const groups = [];
    const shown: Option[] = [];
    for (let i = 0; i < options.length; i += GROUP_SIZE) {
      const slice = options.slice(i, i + GROUP_SIZE);
      const rows = needle
        ? slice.filter((option) => normalizeText(option.label).includes(needle))
        : slice;
      groups.push({ start: shown.length, rows });
      shown.push(...rows);
    }
    return { groups, shown };
  }, [options, needle]);

  const close = () => {
    setOpen(false);
    setQuery(null);
    setActive(-1);
  };

  const openList = (activate: "first" | "last" | "none" | "selected") => {
    setOpen(true);
    setQuery(null);
    if (activate === "first") {
      setActive(0);
    } else if (activate === "last") {
      setActive(options.length - 1);
    } else if (activate === "selected") {
      setActive(options.findIndex((option) => values.includes(option.value)));
    } else {
      setActive(-1);
    }
  };

  const toggle = (option: Option) => {
    const next = values.includes(option.value)
      ? values.filter((value) => value !== option.value)
      : [...values, option.value];
    onChange(next);
    setQuery(null);
    setActive(options.findIndex((candidate) => candidate.value === option.value));
    requestAnimationFrame(() => {
      if (document.activeElement === input.current) {
        input.current?.select();
      }
    });
  };

  const release = () => {
    if (focusCostsScreen()) {
      input.current?.blur();
    }
  };

  const move = (delta: number) => {
    if (!open) {
      openList(delta > 0 ? "first" : "last");
      return;
    }
    if (shown.length === 0) {
      return;
    }
    if (active === -1) {
      setActive(delta > 0 ? 0 : shown.length - 1);
      return;
    }
    setActive((active + delta + shown.length) % shown.length);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case "ArrowDown": {
        if (event.altKey) {
          if (!open) {
            openList("none");
          }
        } else {
          move(1);
        }
        event.preventDefault();
        break;
      }
      case "ArrowUp": {
        if (event.altKey) {
          close();
        } else {
          move(-1);
        }
        event.preventDefault();
        break;
      }
      case "ArrowLeft":
      case "ArrowRight": {
        setActive(-1);
        break;
      }
      case "Enter": {
        if (!open) {
          return;
        }
        event.preventDefault();
        const row = shown[active] ?? (shown.length === 1 ? shown[0] : undefined);
        if (row) {
          toggle(row);
        } else {
          close();
        }
        release();
        break;
      }
      case "Escape": {
        if (!open) {
          return;
        }
        close();
        event.preventDefault();
        break;
      }
      case "Tab": {
        close();
        break;
      }
      default: {
        break;
      }
    }
  };

  useLayoutEffect(() => {
    const element = popup.current;
    const box = input.current;
    if (!element || !box) {
      return;
    }
    const capable = typeof element.showPopover === "function";
    if (!open) {
      if (capable && element.matches(":popover-open")) {
        element.hidePopover();
      }
      return;
    }
    if (capable && !element.matches(":popover-open")) {
      element.showPopover();
    }
    if (!capable) {
      return;
    }
    const place = () => {
      const rect = box.getBoundingClientRect();
      const viewport = globalThis.visualViewport;
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? globalThis.innerHeight);
      const wanted = Math.min(Math.max(shown.length, 1), VISIBLE_ROWS) * ROW_HEIGHT + 8;
      const below = bottom - rect.bottom - GAP;
      const above = rect.top - top - GAP;
      const flipped = wanted > below && above > below;
      const room = Math.max(flipped ? above : below, ROW_HEIGHT * 2);
      const settled = Math.min(wanted, room);
      if (scroller.current) {
        scroller.current.style.maxHeight = `${Math.min(room, VISIBLE_ROWS * ROW_HEIGHT)}px`;
      }
      Object.assign(element.style, {
        position: "fixed",
        inset: "auto",
        margin: "0",
        top: `${flipped ? rect.top - settled - GAP : rect.bottom + GAP}px`,
        left: `${rect.left}px`,
        width: `${rect.width}px`,
      });
    };
    place();
    const options = { capture: true, passive: true };
    globalThis.addEventListener("scroll", place, options);
    globalThis.addEventListener("resize", place, options);
    return () => {
      globalThis.removeEventListener("scroll", place, options);
      globalThis.removeEventListener("resize", place, options);
    };
  }, [open, shown.length]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const outside = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) {
        close();
      }
    };
    document.addEventListener("click", outside);
    return () => document.removeEventListener("click", outside);
  }, [open]);

  // Measure the actual single-line option so zoom and larger default fonts
  // also size the unmounted rows. Reset a narrowed list to its first match.
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || !open) return;
    box.scrollTop = 0;
    setFirstVisible(0);
    const row = box.querySelector<HTMLElement>("[role=option]");
    if (!row) return;
    const measure = () => {
      const height = row.getBoundingClientRect().height;
      if (height > 0) setRowHeight(height);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [open, needle, shown.length]);

  useLayoutEffect(() => {
    const row = scroller.current?.querySelector<HTMLElement>(
      `#${CSS.escape(`${id}-option-${active}`)}`,
    );
    row?.scrollIntoView({ block: "nearest" });
  }, [active, id, rowHeight, needle]);

  const rowAt = (target: EventTarget) => {
    const element = (target as Element).closest<HTMLElement>("[role=option]");
    const index = Number(element?.dataset.index ?? Number.NaN);
    return Number.isInteger(index) ? shown[index] : undefined;
  };

  const onPointerDown = (event: PointerEvent<HTMLUListElement>) => {
    event.preventDefault();
    const row = rowAt(event.target);
    pressed.current = row
      ? { pointerId: event.pointerId, value: row.value, x: event.clientX, y: event.clientY }
      : undefined;
  };

  const onPointerUp = (event: PointerEvent<HTMLUListElement>) => {
    const landing = pressed.current;
    if (landing?.pointerId !== event.pointerId) {
      return;
    }
    pressed.current = undefined;
    const row = rowAt(event.target);
    const travelled = Math.hypot(event.clientX - landing.x, event.clientY - landing.y);
    if (!row || row.value !== landing.value || travelled > TAP_SLOP_PX) {
      return;
    }
    toggle(row);
    release();
  };

  const listboxId = `${id}-listbox`;
  const activeRow = open && shown[active] ? `${id}-option-${active}` : undefined;
  return (
    <div ref={root} className="relative" data-combobox="" data-combobox-multiple="">
      <div data-combobox-shell="" data-results-label={t("Results")}>
        <Input
          bare
          ref={input}
          id={`${id}-input`}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          aria-activedescendant={activeRow}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="none"
          data-combobox-input=""
          className="w-full px-3 py-2 pr-9 text-base sm:text-sm rounded-lg border border-border bg-bg-secondary text-foreground placeholder:text-foreground-muted disabled:opacity-50 disabled:cursor-not-allowed filter-input transition-[border-color,box-shadow] duration-150"
          value={query ?? selectedLabel}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={onKeyDown}
          onBlur={close}
          onClick={(event) => {
            if (open) {
              return;
            }
            openList("selected");
            event.currentTarget.select();
          }}
        />
        <Pressable
          tabIndex={-1}
          aria-label={toggleLabel ?? t("Show options")}
          aria-expanded={open}
          aria-controls={open ? listboxId : undefined}
          data-combobox-toggle=""
          className="absolute inset-y-0 right-0 flex items-center px-2.5 text-foreground-muted"
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            if (open) {
              close();
            } else {
              openList("selected");
            }
            input.current?.focus();
            input.current?.select();
          }}
        >
          <Icon icon={chevronUpDownMini} className="size-4" />
        </Pressable>
        <div
          ref={popup}
          data-combobox-popup=""
          popover="manual"
          hidden={!open}
          className="absolute left-0 right-0 top-full z-40 mt-1 overflow-hidden rounded-xl border border-border bg-bg-secondary shadow-xl"
        >
          <div
            ref={scroller}
            data-combobox-scroller=""
            className="max-h-56 overflow-y-auto"
            onScroll={(event) => {
              if (shown.length > GROUP_SIZE) {
                setFirstVisible(Math.floor(event.currentTarget.scrollTop / rowHeight));
              }
            }}
          >
            <ul
              id={listboxId}
              role="listbox"
              aria-multiselectable="true"
              aria-labelledby={labelId}
              data-combobox-listbox=""
              className="py-1"
              onPointerDown={onPointerDown}
              onPointerUp={onPointerUp}
              onPointerCancel={(event) => {
                if (pressed.current?.pointerId === event.pointerId) {
                  pressed.current = undefined;
                }
              }}
              onPointerMove={(event) => {
                const row = rowAt(event.target);
                const index = row ? shown.indexOf(row) : -1;
                if (index !== -1 && index !== active) {
                  setActive(index);
                }
              }}
            >
              {groups.map(({ start, rows }, group) => {
                const end = start + rows.length;
                if (rows.length === 0) return null;
                // Keep aria-activedescendant mounted even when the pointer scrolls
                // away. Reserve the full scroll range without laying out every label.
                const highlighted = active >= start && active < end;
                if (
                  !highlighted &&
                  (end <= firstVisible - VISIBLE_ROWS || start >= firstVisible + VISIBLE_ROWS * 2)
                ) {
                  return (
                    <li
                      key={group}
                      aria-hidden="true"
                      style={{ height: rows.length * rowHeight }}
                    />
                  );
                }
                return (
                  <OptionGroup
                    key={group}
                    start={start}
                    id={id}
                    rows={rows}
                    size={shown.length}
                    values={values}
                    active={highlighted ? active : -1}
                  />
                );
              })}
            </ul>
          </div>
          <p
            aria-hidden="true"
            hidden={shown.length > 0}
            data-combobox-empty=""
            className="px-3 py-2 text-sm text-foreground-muted"
          >
            {emptyText ?? t("Nothing matches your search.")}
          </p>
        </div>
      </div>
    </div>
  );
}

// Stable groups keep the surrounding rows mounted while the highlight moves.
const GROUP_SIZE = 32;

const OptionGroup = memo(function OptionGroup({
  id,
  rows,
  size,
  values,
  start,
  active,
}: {
  id: string;
  rows: Option[];
  size: number;
  values: string[];
  start: number;
  active: number;
}) {
  return rows.map((option, offset) => {
    const index = start + offset;
    const chosen = values.includes(option.value);
    return (
      <li
        key={option.value}
        id={`${id}-option-${index}`}
        role="option"
        aria-selected={chosen}
        aria-setsize={size}
        aria-posinset={index + 1}
        data-index={index}
        data-active={index === active ? "" : undefined}
        data-chosen={chosen ? "" : undefined}
        className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm text-foreground data-[active]:bg-bg-tertiary data-[chosen]:font-semibold"
      >
        {/* Reserve the check and gap for unselected rows without an invisible SVG. */}
        <span
          data-combobox-option-label=""
          className={chosen ? "grow truncate" : "me-6 grow truncate"}
        >
          {option.label}
        </span>
        {chosen && <Icon icon={checkMini} className="size-4 text-primary" />}
      </li>
    );
  });
});
