import { type ReactNode, useEffect, useRef, useState } from "react";

import { Icon, type IconData } from "../components/Icon";
import { clipboardDocumentOutline, clipboardOutline } from "../components/icons";
import { useT } from "../i18n";
import { Pressable } from "./Button";
import { cx } from "./cx";
import { Input } from "./Input";

const POPOVER =
  "pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md bg-bg-secondary px-2 py-1 text-xs font-medium tracking-[0.01em] text-foreground shadow-(--shadow-card) ring-1 ring-border origin-bottom opacity-0 scale-90 translate-y-0.5 transition duration-150 ease-out data-[show]:opacity-100 data-[show]:scale-100 data-[show]:translate-y-0 data-[show]:duration-300 data-[show]:ease-spring-a-bit";

/** Django's `copy.ts` `FEEDBACK_MS`: how long "Copied!" stays up. */
const FEEDBACK_MS = 1500;

/**
 * Django's `tessera_copy_popover`: the "Copied!" bubble a copy control announces. The words stay
 * through the fade-out, as `copy.ts` keeps them, and go once it ends, so the next copy is
 * announced again.
 */
function CopyPopover({ copied }: { copied: boolean }) {
  const { t } = useT();
  const [said, setSaid] = useState(false);
  if (copied && !said) {
    setSaid(true);
  }
  return (
    <span
      role="status"
      aria-live="polite"
      data-show={copied ? "" : undefined}
      className={POPOVER}
      onTransitionEnd={() => {
        if (!copied) setSaid(false);
      }}
    >
      {said ? t("Copied!") : ""}
    </span>
  );
}

/**
 * Django's `copy.ts`: write to the clipboard, then show the bubble for `FEEDBACK_MS`; a copy
 * while it shows starts the time again. A clipboard that is missing (an insecure context) or
 * refuses shows nothing and leaves a trace in the console. `onDone` runs when the bubble goes,
 * never after the control is gone.
 */
function useCopy(onDone?: () => void): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = (text: string) => {
    if (!("clipboard" in navigator)) {
      console.error("Clipboard API unavailable");
      return;
    }
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
          setCopied(false);
          onDone?.();
        }, FEEDBACK_MS);
      },
      (error: unknown) => {
        console.error("Copy failed:", error);
      },
    );
  };
  return [copied, copy];
}

const COPY_LOOKS = {
  button: "btn btn-secondary text-sm w-full",
  "menu-item":
    "relative w-full px-3 py-2 rounded-lg text-sm text-left text-foreground hover:bg-bg-tertiary focus-visible:bg-bg-tertiary",
  chip: "icon-btn gap-1.5 px-2 py-1 text-sm",
  icon: "icon-btn relative",
} as const;

type CopyProps = {
  text: string;
  /**
   * `button` and `menu-item`: `{% tessera_copy %}`, the children are its icon and label.
   * `chip`: `{% tessera_copy_chip %}`, the text as inline code. `icon`: Django's hand-written
   * `<button class="icon-btn relative" data-copy>`, named by `label`.
   */
  variant?: keyof typeof COPY_LOOKS;
  /** Prefixes this site's address, for a `text` that is a path (`data-copy-origin`). */
  origin?: boolean;
  /** The accessible name of a `chip` or an `icon`, and its tooltip. */
  label?: string;
  /** The size of an `icon`'s glyph. */
  iconClassName?: string;
  /** An `icon`'s glyph, where Django's template picks another than the document. */
  glyph?: IconData;
  /** Runs when the "Copied!" bubble goes, so never after a failed copy (Django's save prompt). */
  onDone?: () => void;
  /** Django's `class`: page layout around the control (`w-auto`, `shrink-0`). */
  className?: string;
  /** Django's `autofocus`: the one thing to do next (a link shown once). */
  autoFocus?: boolean;
  children?: ReactNode;
};

/**
 * Django's copy controls (`copy.ts`): a control that copies `text`, with the "Copied!" bubble.
 * Every look is one ui-sdk button, so a browser agent sees each of them.
 */
export function Copy({
  text,
  variant = "button",
  origin = false,
  label,
  iconClassName = "w-4 h-4",
  glyph = clipboardDocumentOutline,
  onDone,
  className,
  autoFocus,
  children,
}: CopyProps) {
  const { t } = useT();
  const [copied, copy] = useCopy(onDone);
  const name = label ?? t("Copy to clipboard");
  const named = variant === "chip" || variant === "icon";
  return (
    <Pressable
      className={cx(COPY_LOOKS[variant], className)}
      title={named ? name : undefined}
      data-ph-no-capture={variant === "icon" ? "" : undefined}
      autoFocus={autoFocus}
      onClick={() => {
        copy(origin ? `${window.location.origin}${text}` : text);
      }}
    >
      {variant === "chip" && (
        <>
          <code className="text-foreground text-box-trim-both">{text}</code>
          <Icon icon={clipboardOutline} className="size-4 text-foreground-muted" />
        </>
      )}
      {variant === "icon" && <Icon icon={glyph} className={iconClassName} />}
      {named ? <span className="sr-only">{name}</span> : children}
      <CopyPopover copied={copied} />
    </Pressable>
  );
}

const FIELD_LOOK =
  "w-full min-w-0 rounded-lg border border-border bg-bg-tertiary px-3 py-2 text-sm text-foreground-muted";

/**
 * A link shown read-only with its copy button beside it: Django's party invite
 * (`party_detail.html`) and team invitation (`sphere/panel/team.html`).
 */
export function CopyField({
  url,
  copyLabel,
  fieldLabel,
  autoFocus,
  className,
}: {
  url: string;
  /** The copy button's name. */
  copyLabel: string;
  /** The field's own name, where the template gives one. */
  fieldLabel?: string;
  autoFocus?: boolean;
  /** Django's `extra_class`: page layout around the row (`mt-2`). */
  className?: string;
}) {
  return (
    <div className={cx("flex items-center gap-2", className)}>
      <Input
        bare
        data-ph-no-capture=""
        readOnly
        aria-label={fieldLabel}
        value={url}
        className={FIELD_LOOK}
      />
      <Copy
        variant="icon"
        text={url}
        label={copyLabel}
        autoFocus={autoFocus}
        className="shrink-0"
      />
    </div>
  );
}
