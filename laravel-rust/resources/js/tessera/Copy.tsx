import { useState } from "react";

import { Icon } from "../components/Icon";
import { clipboardDocumentOutline } from "../components/icons";
import { useT } from "../i18n";
import { cx } from "./cx";

const POPOVER =
  "pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md bg-bg-secondary px-2 py-1 text-xs font-medium tracking-[0.01em] text-foreground shadow-(--shadow-card) ring-1 ring-border origin-bottom opacity-0 scale-90 translate-y-0.5 transition duration-150 ease-out data-[show]:opacity-100 data-[show]:scale-100 data-[show]:translate-y-0 data-[show]:duration-300 data-[show]:ease-spring-a-bit";

/** Django's `tessera_copy_popover`: the "Copied!" bubble a copy control announces. */
function CopyPopover({ copied }: { copied: boolean }) {
  const { t } = useT();
  return (
    <span role="status" aria-live="polite" data-show={copied ? "" : undefined} className={POPOVER}>
      {copied ? t("Copied!") : ""}
    </span>
  );
}

function useCopy(): [boolean, (text: string) => void] {
  const [copied, setCopied] = useState(false);
  return [
    copied,
    (text) => {
      void navigator.clipboard.writeText(text).then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      });
    },
  ];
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
