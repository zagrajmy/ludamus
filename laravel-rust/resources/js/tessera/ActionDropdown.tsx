import type { MenuHandle } from "@client/menu";

import { router } from "@inertiajs/react";
import {
  type ComponentProps,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { Icon, type IconData } from "../components/Icon";
import { arrowTopRightOnSquareMicro } from "../components/icons";
import { takeEarlyMenuPress } from "../hydration";
import { DANGER_CONFIRM } from "./Button";
import { cx } from "./cx";

/** Django's `components/menu_surface.html`: hidden-state motion that settles on `data-menu-visible`. */
const surfaceMotion =
  "opacity-0 scale-[0.98] translate-y-1 blur-[1px] transition-[opacity,scale,translate,filter] duration-160 ease-out data-[menu-visible]:opacity-100 data-[menu-visible]:scale-100 data-[menu-visible]:translate-y-0 data-[menu-visible]:blur-none data-[menu-visible]:duration-210 data-[menu-visible]:ease-spring-a-bit motion-reduce:scale-100 motion-reduce:translate-y-0";

/**
 * Django's own `menu.ts` on the rendered menu, for as long as it is mounted. An open menu
 * closes when an Inertia visit starts, as a page load closes it in Django.
 */
function useMenu() {
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (root === null) {
      return undefined;
    }
    let handle: MenuHandle | null = null;
    let gone = false;
    void import("@client/menu").then(({ initMenu }) => {
      handle = initMenu(root);
      if (gone) {
        handle?.destroy();
        return;
      }
      const button = buttonRef.current;
      if (button !== null && takeEarlyMenuPress(button)) button.click();
    });
    const stopListening = router.on("start", () => {
      const button = buttonRef.current;
      if (button?.getAttribute("aria-expanded") !== "true") return;
      if (panelRef.current?.contains(document.activeElement)) button.focus({ preventScroll: true });
      handle?.close();
    });
    return () => {
      gone = true;
      stopListening();
      handle?.destroy();
    };
  }, []);
  return { rootRef, buttonRef, panelRef };
}

const ALIGN = { start: "left-0", center: "left-1/2 -translate-x-1/2", end: "right-0" } as const;
const TRIGGERS = { plain: "rounded-lg", secondary: "btn btn-secondary px-4 py-2 text-sm" } as const;

/**
 * A `data-menu` a Django template writes by hand around `components/menu_surface.html`: each
 * part's classes are its whole look.
 */
export type HandMenuLook = {
  /** The wrapper; `relative` unless given. */
  root?: string;
  trigger: string;
  /** Where the panel sits under the trigger; `absolute right-0 top-full mt-2 z-50` unless given. */
  panel?: string;
  /** `menu_surface.html`'s `extra_class`. */
  surface: string;
  /** `menu_surface.html`'s `origin`; `origin-top-right` unless given. */
  origin?: string;
  /** The template's `style="box-shadow: var(--shadow-elevated)"` on the surface (the navbar's menus). */
  elevated?: boolean;
};

/**
 * Django's `{% tessera_action_dropdown %}`: a trigger and the menu of actions under it. Click
 * and keyboard operable, Escape and a press outside close it and focus goes back to the
 * trigger; on a pointer that hovers it opens on hover unless `hover` is off. The behaviour is
 * Django's `menu.ts` itself.
 *
 * With `look` it is a menu a Django template writes by hand (`data-menu` around
 * `menu_surface.html`): the trigger is named by `aria-label`, and hover is off unless asked.
 *
 * NOTE: a disclosure on a native button, not `@ui-sdk/react/menu`: the surface's motion is
 * keyed on `data-menu-visible`, and the panel is hidden only after the exit transition ends. A
 * `role="menu"` would also change what a screen reader hears from Django.
 */
export function ActionDropdown({
  id,
  label,
  trigger,
  align = "end",
  look,
  hover = look === undefined,
  deferItems = false,
  haspopup = false,
  corridor,
  triggerVariant = "plain",
  triggerClassName,
  children,
}: {
  /** The panel's id, which the trigger's `aria-controls` names; Django's row menus give none. */
  id?: string;
  /** The trigger's accessible name when its content is an icon. */
  label?: string;
  trigger: ReactNode;
  align?: keyof typeof ALIGN;
  look?: HandMenuLook;
  hover?: boolean;
  /** For repeated click-only menus, mount the hidden actions on first use. */
  deferItems?: boolean;
  /** Django's `aria-haspopup="true"`, which some hand-written menus put on the trigger. */
  haspopup?: boolean;
  /** Bridges the gap down to the panel for a menu that opens on hover. */
  corridor?: ReactNode;
  triggerVariant?: keyof typeof TRIGGERS;
  /** Layout on top of the trigger's look, never a look of its own. */
  triggerClassName?: string;
  children: ReactNode;
}) {
  const { rootRef, buttonRef, panelRef } = useMenu();
  const [opened, setOpened] = useState(false);
  const pending = deferItems && !hover && !opened;
  // The native menu listener measures the panel and moves focus during this same click.
  const mountItems = () => flushSync(() => setOpened(true));
  return (
    <div
      ref={rootRef}
      className={look ? (look.root ?? "relative") : "relative"}
      data-menu=""
      data-menu-hover={hover ? "" : undefined}
    >
      <button
        ref={buttonRef}
        onClickCapture={pending ? mountItems : undefined}
        type="button"
        data-menu-button=""
        aria-controls={id}
        aria-haspopup={haspopup ? "true" : undefined}
        aria-expanded="false"
        aria-label={look ? label : undefined}
        className={
          look
            ? look.trigger
            : cx(
                "cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
                TRIGGERS[triggerVariant],
                triggerClassName,
              )
        }
      >
        {trigger}
        {!look && label && <span className="sr-only">{label}</span>}
      </button>
      <div
        ref={panelRef}
        id={id}
        data-menu-panel=""
        hidden
        className={
          look
            ? (look.panel ?? "absolute right-0 top-full mt-2 z-50")
            : cx("absolute top-full z-50 pt-2", ALIGN[align])
        }
      >
        {corridor}
        <div
          data-menu-surface=""
          style={look?.elevated ? { boxShadow: "var(--shadow-elevated)" } : undefined}
          className={
            look
              ? cx(look.surface, look.origin ?? "origin-top-right", surfaceMotion)
              : cx(
                  "min-w-52 p-1 rounded-xl border border-border bg-bg-secondary shadow-(--shadow-elevated) origin-top",
                  surfaceMotion,
                )
          }
        >
          {!pending && children}
        </div>
      </div>
    </div>
  );
}

const ITEM =
  "flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap cursor-pointer transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-primary";
const TONES = {
  neutral: "text-foreground-secondary hover:bg-bg-tertiary hover:text-foreground",
  danger: "text-danger hover:bg-danger-bg",
} as const;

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
  tone = "neutral",
  onClick,
  children,
  ...rest
}: ItemProps &
  Omit<ComponentProps<"button">, "type" | "className" | "form" | "children" | "onClick"> & {
    href?: string;
    form?: string;
    external?: boolean;
    /** `danger` for an action that deletes or cannot be undone; a browser agent leaves it to the person. */
    tone?: keyof typeof TONES;
    onClick?: (event: ReactMouseEvent<HTMLElement>) => void;
  }) {
  const classes = cx(ITEM, TONES[tone]);
  // SAFETY: a browser agent does not press a danger item; the person does (agent.ts).
  const guarded = tone === "danger" ? { "data-agent-confirm": DANGER_CONFIRM } : undefined;
  if (href !== undefined) {
    return (
      <a
        href={href}
        {...guarded}
        onClick={onClick}
        className={classes}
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
      {...guarded}
      {...rest}
      onClick={onClick}
      type={form ? "submit" : "button"}
      form={form}
      className={cx(classes, "w-full text-left")}
    >
      <ItemBody icon={icon} detail={detail}>
        {children}
      </ItemBody>
    </button>
  );
}
