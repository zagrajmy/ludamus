import type { ComponentProps, ReactNode } from "react";

import { Link } from "@inertiajs/react";
import { Button as Press } from "@ui-sdk/react/button";

import { Icon, type IconData } from "../components/Icon";
import { bars3Outline, xMarkOutline } from "../components/icons";
import { useT } from "../i18n";
import { cx, look } from "./cx";

type Size = "sm" | "md" | "lg";
type Variant = "primary" | "secondary" | "danger" | "danger-quiet" | "link";

const SIZES = {
  sm: "px-3 py-1.5 text-xs gap-1.5 rounded-xl",
  md: "px-4 py-2 text-sm",
  lg: "px-6 py-3 text-base",
} as const;
const ICON_SIZES = { sm: "w-3.5 h-3.5", md: "w-4 h-4", lg: "w-5 h-5" } as const;

const LOOKS = {
  primary: { classes: "btn btn-primary", sizes: SIZES, icon: "", stretches: true },
  secondary: { classes: "btn btn-secondary", sizes: SIZES, icon: "", stretches: true },
  danger: { classes: "btn btn-danger", sizes: SIZES, icon: "", stretches: true },
  /** `encounter/_organizer_actions.html`'s delete: `.btn` with the danger text and a danger wash on hover. */
  "danger-quiet": {
    classes: "btn text-danger hover:bg-danger-bg",
    sizes: SIZES,
    icon: "",
    stretches: true,
  },
  link: {
    classes:
      "group cursor-pointer whitespace-nowrap rounded-sm text-foreground-muted transition-colors hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&_.btn-label]:underline [&_.btn-label]:underline-offset-3 [&_.btn-label]:decoration-foreground-muted/40 group-hover:[&_.btn-label]:decoration-current",
    sizes: { sm: "text-xs", md: "text-sm", lg: "text-base" },
    icon: "inline align-[-0.2em]",
    stretches: false,
  },
} as const;

export const DANGER_CONFIRM = "This cannot be undone";

type PressProps = Omit<ComponentProps<typeof Press>, "render" | "type" | "className" | "children">;

/**
 * Django's `data-modal-close`: the dialog `element` sits in leaves the way Escape sends it, so
 * `Dialog`'s `onDismiss` (or, for a dialog with `open`, its `onClose`) runs with the exit motion.
 */
export function dismissClosestDialog(element: Element) {
  element.closest("dialog")?.dispatchEvent(new Event("cancel", { cancelable: true }));
}

type Handler = NonNullable<PressProps["onClick"]>;

/**
 * A `Button` is a submit button, as Django's tag is; one that acts on a press says which kind
 * it is, so a `Pressable` turned `Button` never starts submitting the form around it.
 */
type Pressing =
  | { onClick?: undefined }
  | { onClick: Handler; type: "submit" | "button" | "reset" }
  | { onClick?: Handler; href: string };

export type ButtonProps = Omit<PressProps, "onClick"> &
  Pressing & {
    /** Renders an `<a>`; a link button does not stretch on a phone unless told to. */
    href?: string;
    /**
     * With `href`, an Inertia visit (`<Link>`): the next page of this app loads in place, as a
     * page's own `<Link>` does. Without it the link is a plain `<a>` and the browser loads the
     * page, which an address outside Inertia (sign-in, a download, another site) needs.
     */
    visit?: boolean;
    /** With `href`: the `<a>`'s `target` and `rel` (`_blank`, `noopener`). */
    target?: string;
    rel?: string;
    /** Django's `button_type`; `submit` as in `{% tessera_button %}`. */
    type?: "submit" | "button" | "reset";
    variant?: Variant;
    /**
     * `btn` is `.btn`'s own size and nothing else: what a Django template that writes
     * `class="btn btn-primary"` by hand gets. `btn-sm` is the same with `text-sm`, the panel's
     * hand-written `class="btn btn-secondary text-sm"`.
     */
    size?: Size | "btn" | "btn-sm";
    icon?: IconData;
    /** The icon's own classes, where Django's hand-written `.btn` sizes or spaces it. */
    iconClassName?: string;
    fullWidthMobile?: boolean;
    /** Django's `data-modal-close` on a dialog's Cancel: a press closes the dialog it sits in. */
    dismiss?: boolean;
    /** Django's `extra_class`: page layout around the button, never its look. */
    className?: string;
    /** The label. Without one the button is its icon alone, named by `aria-label`. */
    children?: ReactNode;
  };

/**
 * Django's `{% tessera_button %}`: a `<button>`, or an `<a>` with `href` (an Inertia `<Link>`
 * with `visit`), in one of Tessera's looks. The label sits in `.btn-label`, as a surface can
 * only hide what it can select.
 */
export function Button({
  href,
  visit = false,
  target,
  rel,
  type = "submit",
  variant = "primary",
  size = "md",
  icon,
  iconClassName,
  fullWidthMobile,
  dismiss = false,
  disabled = false,
  className,
  onClick,
  children,
  ...rest
}: ButtonProps) {
  const chosen = LOOKS[variant];
  const sized = size === "btn" || size === "btn-sm" ? undefined : size;
  const stretch =
    fullWidthMobile ?? (sized !== undefined && href === undefined && chosen.stretches);
  const classes = cx(
    chosen.classes,
    sized && chosen.sizes[sized],
    size === "btn-sm" && "text-sm",
    stretch && "max-md:w-full",
    disabled && sized !== undefined && "opacity-50 cursor-not-allowed",
    className,
  );
  const body = (
    <>
      {icon && (
        <Icon icon={icon} className={iconClassName ?? cx(ICON_SIZES[sized ?? "md"], chosen.icon)} />
      )}
      {children !== undefined && <span className="btn-label">{children}</span>}
    </>
  );
  // SAFETY: a browser agent does not press a danger button; the person does (agent.ts).
  const guarded = variant.startsWith("danger")
    ? { "data-agent-confirm": DANGER_CONFIRM }
    : undefined;
  if (href !== undefined) {
    return (
      <Press
        {...guarded}
        {...rest}
        disabled={disabled}
        className={classes}
        onClick={onClick}
        render={visit ? <Link href={href} /> : <a href={href} target={target} rel={rel} />}
      >
        {body}
      </Press>
    );
  }
  return (
    <Press
      {...guarded}
      {...rest}
      type={type}
      disabled={disabled}
      className={classes}
      onClick={
        dismiss
          ? (event, details) => {
              const result = onClick?.(event, details);
              dismissClosestDialog(event.currentTarget);
              return result;
            }
          : onClick
      }
    >
      {body}
    </Press>
  );
}

/**
 * A `<button>` that is not one of Tessera's: the page's own classes are its look. For a control
 * Django's template writes by hand (a card that opens, a row that toggles, a chip's remove).
 * `type` is `button` unless given.
 */
export function Pressable({
  type = "button",
  ...rest
}: PressProps & {
  type?: "submit" | "button" | "reset";
  className?: string;
  children?: ReactNode;
}) {
  return <Press {...rest} type={type} />;
}

const TEXT_TONES = {
  muted: "text-foreground-muted hover:text-foreground",
  secondary: "text-foreground-secondary hover:text-foreground",
  primary: "text-primary hover:underline",
  danger: "text-danger hover:text-danger/80",
  /** Muted until pointed at, then the danger colour: a quiet way out ("Cancel signup"). */
  "muted-danger": "text-foreground-secondary hover:text-danger transition-colors",
} as const;
const TEXT_SIZES = { inherit: "", xs: "text-xs", sm: "text-sm" } as const;

/**
 * A quiet text button, the kind Django's templates write by hand beside a row or under a card
 * (`text-sm text-foreground-muted hover:text-foreground`). `tone` is its colour and hover, `size`
 * its type; a danger tone leaves the press to the person, not a browser agent. `type` is
 * `button` unless given.
 */
export function TextAction({
  tone = "muted",
  size = "inherit",
  medium = false,
  type = "button",
  className,
  ...rest
}: PressProps & {
  tone?: keyof typeof TEXT_TONES;
  size?: keyof typeof TEXT_SIZES;
  /** `font-medium`, where the template sets it. */
  medium?: boolean;
  type?: "submit" | "button" | "reset";
  /** Page layout around it (`mt-2`, `inline-flex items-center gap-1`), never its colour. */
  className?: string;
  children: ReactNode;
}) {
  const guarded = tone.includes("danger") ? { "data-agent-confirm": DANGER_CONFIRM } : undefined;
  return (
    <Press
      {...guarded}
      {...rest}
      type={type}
      className={cx(
        "cursor-pointer",
        TEXT_SIZES[size],
        TEXT_TONES[tone],
        medium && "font-medium",
        className,
      )}
    />
  );
}

/**
 * Django's `components/_row_delete_action.html`: a panel row's Delete, or, for a row that
 * cannot be deleted, the reason in its place as text a keyboard reaches. The press opens the
 * page's confirmation (`confirm.ts`); `confirm` is its question, which a browser agent is shown
 * instead of pressing.
 */
export function RowDeleteAction({
  reason,
  confirm,
  onPress,
}: {
  /** Why the row cannot be deleted; null when it can. */
  reason: string | null;
  confirm?: string;
  onPress: () => void;
}) {
  const { t } = useT();
  if (reason !== null) {
    return <span className="text-sm text-foreground-muted">{reason}</span>;
  }
  return (
    <TextAction
      tone="danger"
      size="sm"
      data-agent-confirm={confirm ?? t("Are you sure you want to delete this?")}
      onClick={onPress}
    >
      {t("Delete")}
    </TextAction>
  );
}

/** Tessera's own submit, out of sight: Enter in a filter field submits its form, as Django's
 * `<button type="submit" class="sr-only">` does, and a browser agent can press it by name. */
export function HiddenSubmit({ children }: { children: ReactNode }) {
  return (
    <Press type="submit" className="sr-only">
      {children}
    </Press>
  );
}

/**
 * The grip a reorderable row is dragged by, which also takes the arrow keys the page reorders
 * with (Django's venue tree and programme order). `pointerDrag` is `touch-none`, for a row the
 * page drags by pointer events, so a finger on the grip drags instead of scrolling.
 */
export function DragHandle({
  label,
  pointerDrag = false,
  className,
  ...rest
}: Omit<PressProps, "children"> & {
  label: string;
  pointerDrag?: boolean;
  /** Page layout around it (`shrink-0`). */
  className?: string;
}) {
  return (
    <Press
      {...rest}
      type="button"
      aria-label={label}
      className={cx(
        "icon-btn icon-btn-clear cursor-grab text-foreground-muted active:cursor-grabbing",
        pointerDrag && "touch-none",
        className,
      )}
    >
      <Icon icon={bars3Outline} className="w-4 h-4" />
    </Press>
  );
}

const ICON_BUTTON =
  "inline-flex items-center justify-center shrink-0 rounded-lg cursor-pointer text-foreground-muted bg-transparent border border-transparent transition-[color,background-color,opacity] duration-150 hover:text-foreground hover:bg-bg-tertiary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50 disabled:cursor-not-allowed";
const ICON_BUTTON_PAD = { sm: "p-1.5", md: "p-2", lg: "p-2.5" } as const;
const ICON_BUTTON_ICON = { sm: "w-4 h-4", md: "w-5 h-5", lg: "w-6 h-6" } as const;

/**
 * Django's `{% tessera_icon_button %}`: an action whose whole label is its icon. `label` is the
 * accessible name, and is required: an icon cannot supply one.
 */
export function IconButton({
  icon,
  label,
  size = "md",
  type = "button",
  look: shape = "tessera",
  className,
  bare,
  iconClassName,
  ...rest
}: PressProps & {
  icon: IconData;
  label: string;
  size?: Size;
  type?: "submit" | "button" | "reset";
  /**
   * `plain`: Django's `.icon-btn` (`app.css`), the icon button its templates write by hand;
   * `clear` the same without its fill (`.icon-btn-clear`). `size` does not apply to them.
   */
  look?: "tessera" | "plain" | "clear";
  className?: string;
  /** The page's own classes are the look. */
  bare?: boolean;
  iconClassName?: string;
}) {
  const own =
    shape === "tessera"
      ? cx(ICON_BUTTON, ICON_BUTTON_PAD[size])
      : cx("icon-btn", shape === "clear" && "icon-btn-clear");
  return (
    <Press {...rest} type={type} aria-label={label} className={look(own, className, bare)}>
      <Icon icon={icon} className={iconClassName ?? ICON_BUTTON_ICON[size]} />
    </Press>
  );
}

/**
 * Django's `{% tessera_dialog_close_button %}`: the × in a dialog's header, a 44px touch target.
 * A press closes the dialog it sits in, as `modal.ts` does for `data-modal-close`. `onCover`
 * draws it white, for a button on a cover picture.
 */
export function DialogCloseButton({
  dialogId,
  onCover = false,
  ...rest
}: Omit<PressProps, "onClick"> & { dialogId: string; onCover?: boolean }) {
  const { t } = useT();
  return (
    <Press
      {...rest}
      type="button"
      className={cx(
        "icon-btn icon-btn-clear size-11 shrink-0 justify-center",
        onCover &&
          "text-white hover:text-white hover:bg-white/15 drop-shadow-[0_1px_2px_rgba(0,0,0,0.7)]",
      )}
      data-modal-close={dialogId}
      aria-label={t("Close")}
      onClick={(event) => dismissClosestDialog(event.currentTarget)}
    >
      <Icon icon={xMarkOutline} className="w-5 h-5" />
    </Press>
  );
}
