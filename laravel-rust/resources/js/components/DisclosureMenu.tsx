import { type ReactNode, useEffect, useRef } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])';

/** Django's `components/menu_surface.html`: hidden-state motion that settles on `data-menu-visible`. */
const surfaceMotion =
  "opacity-0 scale-[0.98] translate-y-1 blur-[1px] transition-[opacity,scale,translate,filter] duration-160 ease-out data-[menu-visible]:opacity-100 data-[menu-visible]:scale-100 data-[menu-visible]:translate-y-0 data-[menu-visible]:blur-none data-[menu-visible]:duration-210 data-[menu-visible]:ease-spring-a-bit motion-reduce:scale-100 motion-reduce:translate-y-0";

type Parts = { root: HTMLElement; button: HTMLElement; panel: HTMLElement; surface: HTMLElement };

function toggle({ button, panel, surface }: Parts, open: boolean, animate: boolean) {
  button.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) {
    panel.hidden = false;
  }
  if (animate) {
    surface.style.removeProperty("transition-duration");
    if (open) {
      void surface.offsetWidth;
    }
  } else {
    surface.style.transitionDuration = "0ms";
  }
  surface.toggleAttribute("data-menu-visible", open);
  if (!animate) {
    panel.hidden = !open;
    requestAnimationFrame(() => surface.style.removeProperty("transition-duration"));
  } else if (!open) {
    surface.addEventListener(
      "transitionend",
      () => {
        if (button.getAttribute("aria-expanded") !== "true") {
          panel.hidden = true;
          if (panel.contains(document.activeElement)) {
            button.focus();
          }
        }
      },
      { once: true },
    );
  }
}

/** Wires Django's `menu.ts` behaviour onto the rendered menu; returns the cleanup. */
function wire(parts: Parts, hover: boolean) {
  const { root, button, panel } = parts;
  const isOpen = () => button.getAttribute("aria-expanded") === "true";
  const hoverQuery = window.matchMedia("(hover: hover)");
  const onClick = (event: MouseEvent) => {
    const open = !isOpen();
    toggle(parts, open, event.detail > 0);
    if (open) {
      panel.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    }
  };
  const onEnter = () => {
    if (hover && hoverQuery.matches && !isOpen()) {
      toggle(parts, true, true);
    }
  };
  const onLeave = () => {
    if (hover && hoverQuery.matches && isOpen()) {
      toggle(parts, false, true);
    }
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !isOpen()) {
      return;
    }
    const hadFocus = root.contains(document.activeElement);
    toggle(parts, false, true);
    if (hadFocus) {
      button.focus();
    }
  };
  const onOutsideClick = (event: MouseEvent) => {
    if (isOpen() && !root.contains(event.target as Node)) {
      toggle(parts, false, event.detail > 0);
    }
  };
  const onFocusIn = (event: FocusEvent) => {
    if (isOpen() && !root.contains(event.target as Node)) {
      toggle(parts, false, false);
    }
  };
  button.addEventListener("click", onClick);
  button.addEventListener("pointerenter", onEnter);
  root.addEventListener("pointerleave", onLeave);
  document.addEventListener("keydown", onKey);
  document.addEventListener("click", onOutsideClick);
  document.addEventListener("focusin", onFocusIn);
  return () => {
    button.removeEventListener("click", onClick);
    button.removeEventListener("pointerenter", onEnter);
    root.removeEventListener("pointerleave", onLeave);
    document.removeEventListener("keydown", onKey);
    document.removeEventListener("click", onOutsideClick);
    document.removeEventListener("focusin", onFocusIn);
  };
}

type Props = {
  id: string;
  label: string;
  buttonClass: string;
  button: ReactNode;
  surfaceClass: string;
  origin?: string;
  /** Opens on hover-capable pointers; `corridor` bridges the gap down to the panel. */
  hover?: boolean;
  corridor?: ReactNode;
  children: ReactNode;
};

/**
 * Django's accessible disclosure menu (`menu.ts`): click and keyboard operable with a
 * live aria-expanded, Escape and outside clicks close it, and the surface animates.
 */
export function DisclosureMenu(props: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const hover = props.hover ?? false;
  useEffect(() => {
    const [root, button, panel, surface] = [
      rootRef.current,
      buttonRef.current,
      panelRef.current,
      surfaceRef.current,
    ];
    if (root === null || button === null || panel === null || surface === null) {
      return undefined;
    }
    return wire({ root, button, panel, surface }, hover);
  }, [hover]);
  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-controls={props.id}
        aria-expanded="false"
        aria-label={props.label}
        className={props.buttonClass}
      >
        {props.button}
      </button>
      <div ref={panelRef} id={props.id} hidden className="absolute right-0 top-full mt-2 z-50">
        {props.corridor}
        <div
          ref={surfaceRef}
          data-menu-surface=""
          style={{ boxShadow: "var(--shadow-elevated)" }}
          className={`${props.surfaceClass} ${props.origin ?? "origin-top-right"} ${surfaceMotion}`}
        >
          {props.children}
        </div>
      </div>
    </div>
  );
}
