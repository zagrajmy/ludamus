import { useState } from "react";

import { Icon } from "../components/Icon";
import { clipboardDocumentOutline } from "../components/icons";
import { useT } from "../i18n";

/** Django's `tessera_copy_chip`: inline code that copies itself, with a "Copied!" bubble. */
export function CopyChip({ text }: { text: string }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="icon-btn gap-1.5 px-2 py-1 text-sm"
      title={t("Copy to clipboard")}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        });
      }}
    >
      <code className="text-foreground text-box-trim-both">{text}</code>
      <Icon icon={clipboardDocumentOutline} className="shrink-0 size-4 text-foreground-muted" />
      <span className="sr-only">{t("Copy to clipboard")}</span>
      <span
        role="status"
        aria-live="polite"
        data-show={copied ? "" : undefined}
        className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 whitespace-nowrap rounded-md bg-bg-secondary px-2 py-1 text-xs font-medium tracking-[0.01em] text-foreground shadow-(--shadow-card) ring-1 ring-border origin-bottom opacity-0 scale-90 translate-y-0.5 transition duration-150 ease-out data-[show]:opacity-100 data-[show]:scale-100 data-[show]:translate-y-0 data-[show]:duration-300 data-[show]:ease-spring-a-bit"
      >
        {copied ? t("Copied!") : ""}
      </span>
    </button>
  );
}
