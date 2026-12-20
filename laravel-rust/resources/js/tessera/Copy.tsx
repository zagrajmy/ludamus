import { type ReactNode, useRef, useState } from "react";

import { Icon } from "../components/Icon";
import { clipboardDocumentOutline } from "../components/icons";
import { useT } from "../i18n";
import { Pressable } from "./Button";
import { cx } from "./cx";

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
 * refuses shows nothing and leaves a trace in the console. `onDone` runs when the bubble goes.
 */
function useCopy(onDone?: () => void): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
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

/**
 * Django's bespoke `<button class="icon-btn relative" data-copy data-copy-origin>` with
 * `tessera_copy_popover`: an icon that copies this site's `path` as a full address.
 */
export function CopyLinkButton({
  path,
  label,
  iconClassName,
  className,
}: {
  path: string;
  label: string;
  iconClassName: string;
  /** Django's `extra_class`: page layout around the button. */
  className?: string;
}) {
  const [copied, copy] = useCopy();
  return (
    <button
      type="button"
      className={cx("icon-btn relative", className)}
      data-ph-no-capture=""
      title={label}
      onClick={() => {
        copy(`${window.location.origin}${path}`);
      }}
    >
      <Icon icon={clipboardDocumentOutline} className={iconClassName} />
      <span className="sr-only">{label}</span>
      <CopyPopover copied={copied} />
    </button>
  );
}

/** Django's `tessera_copy_chip`: inline code that copies itself, with a "Copied!" bubble. */
export function CopyChip({ text }: { text: string }) {
  const { t } = useT();
  const [copied, copy] = useCopy();
  return (
    <button
      type="button"
      className="icon-btn gap-1.5 px-2 py-1 text-sm"
      title={t("Copy to clipboard")}
      onClick={() => {
        copy(text);
      }}
    >
      <code className="text-foreground text-box-trim-both">{text}</code>
      <Icon icon={clipboardDocumentOutline} className="shrink-0 size-4 text-foreground-muted" />
      <span className="sr-only">{t("Copy to clipboard")}</span>
      <CopyPopover copied={copied} />
    </button>
  );
}

const COPY_LOOKS = {
  button: "btn btn-secondary text-sm w-full",
  "menu-item":
    "relative w-full px-3 py-2 rounded-lg text-sm text-left text-foreground hover:bg-bg-tertiary focus-visible:bg-bg-tertiary",
} as const;

/**
 * Django's `{% tessera_copy %}`: a control that copies `text`, drawn as a secondary button or as
 * a row of a dropdown menu, with the "Copied!" bubble. `origin` prefixes this site's address, for
 * a `text` that is a path. The children are its icon and label.
 */
export function Copy({
  text,
  variant = "button",
  origin = false,
  onDone,
  className,
  children,
}: {
  text: string;
  variant?: keyof typeof COPY_LOOKS;
  origin?: boolean;
  /** Runs when the "Copied!" bubble goes, so never after a failed copy (Django's save prompt). */
  onDone?: () => void;
  /** Django's `class`: page layout around the control (`w-auto`). */
  className?: string;
  children: ReactNode;
}) {
  const [copied, copy] = useCopy(onDone);
  return (
    <Pressable
      className={cx(COPY_LOOKS[variant], className)}
      onClick={() => {
        copy(origin ? `${window.location.origin}${text}` : text);
      }}
    >
      {children}
      <CopyPopover copied={copied} />
    </Pressable>
  );
}
