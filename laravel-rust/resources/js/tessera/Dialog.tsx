import { type ReactNode, type Ref, useCallback, useEffect, useId, useRef, useState } from "react";

import { Icon } from "../components/Icon";
import { bellAlertOutline, exclamationTriangleOutline } from "../components/icons";
import { Button } from "./Button";
import { Checkbox } from "./Checkbox";
import { cx } from "./cx";

const MD = "w-[calc(100%-2rem)] max-w-md p-0";

const isAppleTouchDevice = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

/**
 * Django's `dismissDialog` (`modal.ts`): the dialog leaves inside a view transition, so
 * `modal.css` draws `modal-close-out` on its snapshot (`app-modal`) while the page under it
 * stays live (`vt-page-live`). No transition under reduced motion, on Apple touch devices,
 * where its capture holds every tap for about a second, or where the browser has none.
 */
export function dismissDialog(dialog: HTMLDialogElement) {
  const plain =
    typeof document.startViewTransition !== "function" ||
    globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches ||
    isAppleTouchDevice();
  if (plain) {
    dialog.close();
    return;
  }
  const root = document.documentElement;
  root.classList.add("vt-page-live");
  const transition = document.startViewTransition(() => dialog.close());
  void transition.ready.catch(() => null);
  void transition.finished.catch(() => null).finally(() => root.classList.remove("vt-page-live"));
}

/**
 * Django's `<dialog class="modal">`: a modal dialog that eases in and out. It opens on
 * `modal.css`'s transition, keyed on the `open` attribute with `@starting-style`, and leaves
 * on its `modal-close-out` keyframes; so the element stays mounted while shut, and what the
 * dialog shows must not change in the render that shuts it. Escape and a press on the backdrop
 * close it, and focus goes back to whatever opened it.
 *
 * Without `open` the caller opens it through `ref` (a dialog its address opens, as
 * `useUrlDialog` does); Escape and the backdrop still close it, and `onClose` follows.
 *
 * `onDismiss` replaces `dismissDialog` for Escape and a press on the backdrop, for a dialog that
 * leaves in its own motion (the session dialog morphs back into its card).
 *
 * NOTE: the native element, not `@ui-sdk/react/dialog`: `modal.css` selects `dialog[open]` and
 * `::backdrop`, which only a `<dialog>` in the top layer has.
 */
export function Dialog({
  id,
  open,
  onClose,
  onDismiss = dismissDialog,
  role,
  labelledBy,
  describedBy,
  capped = false,
  size,
  className,
  ref,
  children,
}: {
  id?: string;
  open?: boolean;
  onClose: () => void;
  role?: "alertdialog";
  /** The id of the heading that names the dialog. */
  labelledBy: string;
  describedBy?: string;
  /** Django's `.modal-capped`: no taller than the visible viewport allows. */
  capped?: boolean;
  /** `md`: Django's `w-[calc(100%-2rem)] max-w-md p-0`, the size of a form or a question. */
  size?: "md";
  /** The dialog's size and padding (`max-w-2xl p-0`), never its look. */
  className?: string;
  /** An object or a callback ref; the caller opens a dialog without `open` through it. */
  ref?: Ref<HTMLDialogElement>;
  /** How Escape and the backdrop close a dialog without `open`; `dismissDialog` unless given. */
  onDismiss?: (dialog: HTMLDialogElement) => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const attach = useCallback(
    (element: HTMLDialogElement | null) => {
      dialog.current = element;
      if (typeof ref === "function") {
        const cleanup = ref(element);
        return typeof cleanup === "function" ? cleanup : undefined;
      }
      if (ref) ref.current = element;
      return undefined;
    },
    [ref],
  );
  useEffect(() => {
    const element = dialog.current;
    if (element === null || open === undefined) {
      return;
    }
    if (open && !element.open) {
      element.showModal();
    }
    if (!open && element.open) {
      dismissDialog(element);
    }
  }, [open]);
  return (
    <dialog
      ref={attach}
      id={id}
      role={role}
      className={cx("modal", capped && "modal-capped", size === "md" && MD, className)}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onCancel={(event) => {
        event.preventDefault();
        if (open === undefined) onDismiss(event.currentTarget);
        else onClose();
      }}
      onClose={() => {
        if (open !== false) onClose();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        const inside =
          event.clientX >= box.left &&
          event.clientX <= box.right &&
          event.clientY >= box.top &&
          event.clientY <= box.bottom;
        if (inside) return;
        if (open === undefined) onDismiss(event.currentTarget);
        else onClose();
      }}
    >
      {children}
    </dialog>
  );
}

const ICONS = {
  "exclamation-triangle": { icon: exclamationTriangleOutline, tone: "text-danger" },
  "bell-alert": { icon: bellAlertOutline, tone: "text-primary" },
} as const;

/**
 * Django's `components/confirm-dialog.html` with `confirm.ts`: a question with Cancel and
 * Confirm, a danger one by default. Cancel takes focus when it opens.
 */
export function ConfirmDialog({
  open,
  message,
  labels,
  onClose,
  onConfirm,
  variant = "danger",
  icon = "exclamation-triangle",
  option,
}: {
  open: boolean;
  message: string;
  labels: { title: string; cancel: string; confirm: string };
  onClose: () => void;
  onConfirm: () => void;
  /** Django's `data-confirm-option`: an extra the question offers with the action. */
  option?: { label: string; checked: boolean; onChange: (checked: boolean) => void };
  /** Django's `data-confirm-variant`: the confirm button's look. */
  variant?: "danger" | "primary";
  /** Django's `data-confirm-icon`. */
  icon?: keyof typeof ICONS;
}) {
  const id = useId();
  const [shown, setShown] = useState(message);
  if (open && shown !== message) {
    setShown(message);
  }
  return (
    <Dialog
      open={open}
      onClose={onClose}
      role="alertdialog"
      labelledBy={`${id}-title`}
      describedBy={`${id}-message`}
      size="md"
    >
      <div className="flex items-start gap-3 px-6 py-4">
        <span className={cx("mt-0.5 flex-shrink-0", ICONS[icon].tone)} data-confirm-icon={icon}>
          <Icon icon={ICONS[icon].icon} className="w-6 h-6" />
        </span>
        <div>
          <h3 id={`${id}-title`} className="font-semibold text-foreground" data-ph-mask="">
            {labels.title}
          </h3>
          <p
            id={`${id}-message`}
            className="mt-1 text-sm text-foreground-secondary whitespace-pre-line text-pretty"
            data-ph-mask=""
          >
            {shown}
          </p>
          {option !== undefined && (
            <div className="mt-3">
              <Checkbox
                label={option.label}
                checked={option.checked}
                onChange={(event) => {
                  option.onChange(event.currentTarget.checked);
                }}
              />
            </div>
          )}
        </div>
      </div>
      <div
        className="modal-footer-lg flex justify-end gap-2 px-6"
        data-agent-confirm={shown}
        data-ph-block=""
      >
        <Button type="button" variant="secondary" size="btn" autoFocus onClick={onClose}>
          {labels.cancel}
        </Button>
        <Button
          type="button"
          variant={variant}
          size="btn"
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          {labels.confirm}
        </Button>
      </div>
    </Dialog>
  );
}
