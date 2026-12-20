import { router } from "@inertiajs/react";
import {
  type ComponentProps,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
} from "react";

import { Icon, type IconData } from "../components/Icon";
import { arrowTopRightOnSquareMicro } from "../components/icons";
import { pinIfClipped } from "../menu-pin";
import { cx } from "./cx";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])';

/** Django's `components/menu_surface.html`: hidden-state motion that settles on `data-menu-visible`. */
const surfaceMotion =
  "opacity-0 scale-[0.98] translate-y-1 blur-[1px] transition-[opacity,scale,translate,filter] duration-160 ease-out data-[menu-visible]:opacity-100 data-[menu-visible]:scale-100 data-[menu-visible]:translate-y-0 data-[menu-visible]:blur-none data-[menu-visible]:duration-210 data-[menu-visible]:ease-spring-a-bit motion-reduce:scale-100 motion-reduce:translate-y-0";

type Parts = { root: HTMLElement; button: HTMLElement; panel: HTMLElement; surface: HTMLElement };

const unpins = new WeakMap<HTMLElement, () => void>();

/** Undoes `menu-pin.ts`'s pinning of an open panel, if it was pinned. */
function release(panel: HTMLElement) {
  unpins.get(panel)?.();
  unpins.delete(panel);
}

function toggle(parts: Parts, open: boolean, animate: boolean) {
  const { button, panel, surface } = parts;
  button.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) {
    panel.hidden = false;
    release(panel);
    unpins.set(
      panel,
      pinIfClipped(panel, button, () => toggle(parts, false, false)),
    );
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
    if (!open) release(panel);
    requestAnimationFrame(() => surface.style.removeProperty("transition-duration"));
  } else if (!open) {
    surface.addEventListener(
      "transitionend",
      () => {
        if (button.getAttribute("aria-expanded") !== "true") {
          panel.hidden = true;
          release(panel);
          if (panel.contains(document.activeElement)) {
            button.focus();
          }
        }
      },
      { once: true },
    );
  }
}

/**
 * Wires Django's `menu.ts` behaviour onto the rendered menu, its pinning of a panel a card would
 * cut off included (`menu-pin.ts`); returns the cleanup.
 */
function wire(parts: Parts, hover: boolean) {
  const { root, button, panel } = parts;
  const isOpen = () => button.getAttribute("aria-expanded") === "true";
  const hoverQuery = window.matchMedia("(hover: hover)");
  const onClick = (event: MouseEvent) => {
    const open = !isOpen();
    toggle(parts, open, event.detail > 0);
    if (open) {
      // NOTE: a pinned panel no longer moves with the page, so scrolling to the focused item
      // would leave it hanging away from its trigger.
      panel
        .querySelector<HTMLElement>(FOCUSABLE)
        ?.focus({ preventScroll: panel.hasAttribute("popover") });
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
  // NOTE: Django's menus close when the next page loads; an Inertia visit keeps this one mounted.
  const onVisit = () => {
    if (!isOpen()) return;
    if (panel.contains(document.activeElement)) button.focus({ preventScroll: true });
    toggle(parts, false, false);
  };
  const stopListening = router.on("start", onVisit);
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
    stopListening();
    release(panel);
  };
}

/** The four parts `menu.ts` works on, and its behaviour wired onto them while mounted. */
function useMenu(hover: boolean) {
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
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
  return { rootRef, buttonRef, panelRef, surfaceRef } satisfies Record<string, RefObject<unknown>>;
}

type Props = {
  /** The panel's id, which the button's `aria-controls` names; Django's row menus give none. */
  id?: string;
  label: string;
  buttonClass: string;
  button: ReactNode;
  surfaceClass: string;
  origin?: string;
  /** Where the panel sits under the button; `absolute right-0 top-full mt-2 z-50` unless given. */
  panelClass?: string;
  /** The wrapper's classes; `relative` unless given. */
  rootClass?: string;
  /** Django's `aria-haspopup="true"` on the button, which some templates write. */
  haspopup?: boolean;
  /** The surface's `--shadow-elevated`; off where the template gives the surface its own. */
  elevated?: boolean;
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
  const { rootRef, buttonRef, panelRef, surfaceRef } = useMenu(props.hover ?? false);
  return (
    <div ref={rootRef} className={props.rootClass ?? "relative"} data-menu="">
      <button
        ref={buttonRef}
        type="button"
        data-menu-button=""
        aria-controls={props.id}
        aria-haspopup={props.haspopup ? "true" : undefined}
        aria-expanded="false"
        aria-label={props.label}
        className={props.buttonClass}
      >
        {props.button}
      </button>
      <div
        ref={panelRef}
        id={props.id}
        data-menu-panel=""
        hidden
        className={props.panelClass ?? "absolute right-0 top-full mt-2 z-50"}
      >
        {props.corridor}
        <div
          ref={surfaceRef}
          data-menu-surface=""
          style={props.elevated === false ? undefined : { boxShadow: "var(--shadow-elevated)" }}
          className={`${props.surfaceClass} ${props.origin ?? "origin-top-right"} ${surfaceMotion}`}
        >
          {props.children}
        </div>
      </div>
    </div>
  );
}

const ALIGN = { start: "left-0", center: "left-1/2 -translate-x-1/2", end: "right-0" } as const;
const TRIGGERS = { plain: "rounded-lg", secondary: "btn btn-secondary px-4 py-2 text-sm" } as const;

/**
 * Django's `{% tessera_action_dropdown %}`: a trigger and the menu of actions under it. Click
 * and keyboard operable, Escape and a press outside close it and focus goes back to the
 * trigger; on a pointer that hovers it opens on hover unless `hover` is off.
 *
 * NOTE: `menu.ts`'s disclosure on a native button, not `@ui-sdk/react/menu`: the surface's
 * motion is keyed on `data-menu-visible`, and the panel is hidden only after the exit
 * transition ends. A `role="menu"` would also change what a screen reader hears from Django.
 */
export function ActionDropdown({
  id,
  label,
  trigger,
  align = "end",
  hover = true,
  triggerVariant = "plain",
  triggerClassName,
  children,
}: {
  id: string;
  /** The trigger's accessible name when its content is an icon. */
  label?: string;
  trigger: ReactNode;
  align?: keyof typeof ALIGN;
  hover?: boolean;
  triggerVariant?: keyof typeof TRIGGERS;
  /** Layout on top of the trigger's look, never a look of its own. */
  triggerClassName?: string;
  children: ReactNode;
}) {
  const { rootRef, buttonRef, panelRef, surfaceRef } = useMenu(hover);
  return (
    <div ref={rootRef} className="relative" data-menu="" data-menu-hover={hover ? "" : undefined}>
      <button
        ref={buttonRef}
        type="button"
        data-menu-button=""
        aria-controls={id}
        aria-expanded="false"
        className={cx(
          "cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
          TRIGGERS[triggerVariant],
          triggerClassName,
        )}
      >
        {trigger}
        {label && <span className="sr-only">{label}</span>}
      </button>
      <div
        ref={panelRef}
        id={id}
        data-menu-panel=""
        hidden
        className={cx("absolute top-full z-50 pt-2", ALIGN[align])}
      >
        <div
          ref={surfaceRef}
          data-menu-surface=""
          className={cx(
            "min-w-52 p-1 rounded-xl border border-border bg-bg-secondary shadow-(--shadow-elevated) origin-top",
            surfaceMotion,
          )}
        >
          {children}
        </div>
      </div>
    </div>
  );
}

const ITEM =
  "flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap cursor-pointer text-foreground-secondary transition-colors duration-150 hover:bg-bg-tertiary hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary";

type ItemProps = {
  icon?: IconData;
  /** A muted second line under the label. */
  detail?: string;
  children: ReactNode;
};

function ItemBody({ icon, detail, children }: ItemProps) {
  return (
    <>
      {icon && (
        <span aria-hidden="true" className="shrink-0 opacity-60">
          <Icon icon={icon} className="w-4 h-4" />
        </span>
      )}
      {detail ? (
        <span className="grid whitespace-normal">
          <span>{children}</span>
          <span className="text-xs font-normal text-foreground-muted">{detail}</span>
        </span>
      ) : (
        <span>{children}</span>
      )}
    </>
  );
}

/**
 * Django's `{% tessera_action_dropdown_item %}`: one row of an action dropdown. With `href` a
 * link (`external` opens a new tab), with `form` a submit button of that form, with neither a
 * plain button. `onClick` runs on a link too, before the browser follows it (Django's page
 * scripts listen there: the encounter page collapses its save prompt on a picked calendar).
 */
export function ActionDropdownItem({
  href,
  form,
  external = false,
  icon,
  detail,
  onClick,
  children,
  ...rest
}: ItemProps &
  Omit<ComponentProps<"button">, "type" | "className" | "form" | "children" | "onClick"> & {
    href?: string;
    form?: string;
    external?: boolean;
    onClick?: (event: ReactMouseEvent<HTMLElement>) => void;
  }) {
  if (href !== undefined) {
    return (
      <a
        href={href}
        onClick={onClick}
        className={ITEM}
        target={external ? "_blank" : undefined}
        rel={external ? "noopener" : undefined}
      >
        <ItemBody icon={icon} detail={detail}>
          {children}
        </ItemBody>
        {external && (
          <span aria-hidden="true" className="shrink-0 ml-auto pl-3 opacity-40">
            <Icon icon={arrowTopRightOnSquareMicro} className="w-3.5 h-3.5" />
          </span>
        )}
      </a>
    );
  }
  return (
    <button
      {...rest}
      onClick={onClick}
      type={form ? "submit" : "button"}
      form={form}
      className={`${ITEM} w-full text-left`}
    >
      <ItemBody icon={icon} detail={detail}>
        {children}
      </ItemBody>
    </button>
  );
}
