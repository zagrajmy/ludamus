import { useEffect, useRef, useState } from "react";

import { useT } from "../../i18n";
import { CsrfField } from "../CsrfField";
import { Icon } from "../Icon";
import { checkCircleMini, keyMini, xMarkMini } from "../icons";

const PARAM = "enter-code";

const wantsDialog = () =>
  typeof window !== "undefined" && new URLSearchParams(window.location.search).has(PARAM);

function setParam(on: boolean) {
  const url = new URL(globalThis.location.href);
  if (on) {
    url.searchParams.set(PARAM, "1");
  } else {
    url.searchParams.delete(PARAM);
  }
  globalThis.history.replaceState(globalThis.history.state, "", url);
}

/** Django's anonymous-mode box on the event page, and the dialog that swaps the code. */
export function AnonymousMode({ code }: { code: string }) {
  const { t } = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(wantsDialog);

  useEffect(() => {
    const element = dialog.current;
    if (element === null) {
      return;
    }
    if (open && !element.open) {
      element.showModal();
    }
    if (!open && element.open) {
      element.close();
    }
  }, [open]);

  const show = (next: boolean) => {
    setOpen(next);
    setParam(next);
  };

  return (
    <>
      <div className="mb-4 print:hidden">
        <h2 className="font-semibold mb-2">{t("Anonymous Mode Active")}</h2>
        <p className="mb-2">
          {t("Your Anonymous Code")}: <strong className="text-lg">{code}</strong>
          <br />
          <small className="text-foreground-muted">
            {t("Save this code to manage your enrollment later")}
          </small>
        </p>
        <div className="flex flex-wrap gap-2" role="group">
          <a
            href={`?${PARAM}=1`}
            className="btn btn-secondary text-sm"
            aria-controls="anonymousCodeModal"
            aria-haspopup="dialog"
            onClick={(event) => {
              event.preventDefault();
              show(true);
            }}
          >
            <Icon icon={keyMini} className="w-4 h-4" /> {t("Enter Different Code")}
          </a>
          <a href="/anonymous/do/reset/" className="btn btn-primary text-sm">
            <Icon icon={checkCircleMini} className="w-4 h-4" /> {t("Finish")}
          </a>
        </div>
      </div>
      <dialog
        ref={dialog}
        id="anonymousCodeModal"
        className="modal p-0"
        aria-labelledby="anonymousCodeModal-title"
        onCancel={(event) => {
          event.preventDefault();
          show(false);
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            show(false);
          }
        }}
      >
        <div className="px-6 py-4 border-b border-border flex items-center justify-between">
          <h3 id="anonymousCodeModal-title" className="font-semibold text-foreground">
            {t("Enter Different Code")}
          </h3>
          <button
            type="button"
            className="icon-btn icon-btn-clear size-11 shrink-0 justify-center"
            aria-label={t("Close")}
            onClick={() => show(false)}
          >
            <Icon icon={xMarkMini} className="w-5 h-5" />
          </button>
        </div>
        <form method="post" action="/anonymous/do/load">
          <div className="px-6 py-4">
            <CsrfField />
            <div className="mb-3">
              <label
                htmlFor="modalCode"
                className="block text-sm font-medium text-foreground-secondary mb-1"
              >
                {t("Anonymous Code")}
              </label>
              <input
                type="text"
                id="modalCode"
                name="code"
                placeholder={t("Enter your code")}
                maxLength={6}
                required
                className="w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border bg-bg-secondary text-foreground placeholder:text-foreground-muted"
              />
              <p className="text-xs mt-1 text-foreground-muted">
                {t("This will replace your current anonymous session")}
              </p>
            </div>
          </div>
          <div className="modal-footer-lg px-6 pt-4 border-t border-border flex justify-end gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => show(false)}>
              {t("Cancel")}
            </button>
            <button type="submit" className="btn btn-primary">
              {t("Switch to This Code")}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
