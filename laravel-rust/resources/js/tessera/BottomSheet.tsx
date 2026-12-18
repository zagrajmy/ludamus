import { usePage } from "@inertiajs/react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { type SheetParts, reopenInvalid, wireBottomSheet } from "../bottom-sheet";
import { Icon } from "../components/Icon";
import { xMarkOutline } from "../components/icons";
import { useT } from "../i18n";
import { ConfirmDialog } from "./Dialog";

/** Django's `{% bottom_sheet %}`: a card from `lg` up, a modal sheet below it with a handle
 * to drag, a Close link, and a question before a half-filled form is thrown away. */
export function BottomSheet({
  id,
  title,
  closeUrl,
  height,
  open,
  level = 1,
  children,
}: {
  id: string;
  title: string;
  closeUrl: string;
  height: "full" | "half";
  open: boolean;
  /** The title's heading level: 1 where the sheet is the page, 2 inside one. */
  level?: 1 | 2;
  children: ReactNode;
}) {
  const { t } = useT();
  const section = useRef<HTMLElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLAnchorElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const Heading = level === 1 ? "h1" : "h2";
  const [discard, setDiscard] = useState<(() => void) | null>(null);
  const parts = (): SheetParts | null => {
    const [el, back, link, grip, name] = [
      section.current,
      backdrop.current,
      close.current,
      handle.current,
      heading.current,
    ];
    if (el === null || back === null || link === null || grip === null || name === null) {
      return null;
    }
    return {
      el,
      backdrop: back,
      closeLink: link,
      handle: grip,
      title: name,
      confirmDiscard: (then) => setDiscard(() => then),
    };
  };
  useEffect(() => {
    const found = parts();
    return found === null ? undefined : wireBottomSheet(found);
    // NOTE: wired again when the page opens or shuts the sheet, as a fresh Django page would.
  }, [open]);
  // NOTE: each page Inertia lands on (a refused form comes back in place) says again whether a
  // field is invalid.
  const landed = usePage();
  useEffect(() => {
    const found = parts();
    if (found !== null) reopenInvalid(found);
  }, [landed]);
  return (
    <>
      <section
        ref={section}
        id={id}
        className="bottom-sheet"
        data-bottom-sheet=""
        data-height={height}
        data-open={open ? "" : undefined}
        aria-labelledby={`${id}-title`}
      >
        {/* NOTE: a native button: `bottom-sheet.ts` drags it and rewrites its label. */}
        <button
          ref={handle}
          type="button"
          className="bottom-sheet-handle"
          data-label-grow={t("Expand to full height")}
          data-label-shrink={t("Shrink to half height")}
          aria-label={t("Expand to full height")}
        />
        <div className="bottom-sheet-header">
          <Heading
            ref={heading}
            id={`${id}-title`}
            className="text-lg lg:text-xl font-semibold min-w-0 break-words outline-none"
            tabIndex={-1}
          >
            {title}
          </Heading>
          <a
            ref={close}
            href={closeUrl}
            className="bottom-sheet-close icon-btn size-11 items-center justify-center"
          >
            <Icon icon={xMarkOutline} className="w-5 h-5" />
            <span className="sr-only">{t("Close")}</span>
          </a>
        </div>
        <div className="bottom-sheet-body">{children}</div>
      </section>
      <div ref={backdrop} className="bottom-sheet-backdrop" hidden />
      <ConfirmDialog
        open={discard !== null}
        message={t("Discard your unsaved changes?")}
        labels={{ title: t("Please confirm"), cancel: t("Cancel"), confirm: t("Discard") }}
        onClose={() => setDiscard(null)}
        onConfirm={() => discard?.()}
      />
    </>
  );
}
