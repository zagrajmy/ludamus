import { useState } from "react";

import { useT } from "../../i18n";
import { Button, DialogCloseButton } from "../../tessera/Button";
import { Dialog } from "../../tessera/Dialog";
import { Input } from "../../tessera/Input";
import { Label } from "../../tessera/Label";
import { CsrfField } from "../CsrfField";
import { Icon } from "../Icon";
import { checkCircleMini, keyMini } from "../icons";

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
  const [open, setOpen] = useState(wantsDialog);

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
      <Dialog
        id="anonymousCodeModal"
        open={open}
        onClose={() => show(false)}
        labelledBy="anonymousCodeModal-title"
        className="p-0"
      >
        <div className="px-6 py-4 border-b border-border flex items-center justify-between">
          <h3 id="anonymousCodeModal-title" className="font-semibold text-foreground">
            {t("Enter Different Code")}
          </h3>
          <DialogCloseButton dialogId="anonymousCodeModal" onClick={() => show(false)} />
        </div>
        <form method="post" action="/anonymous/do/load">
          <div className="px-6 py-4">
            <CsrfField />
            <div className="mb-3">
              <Label
                bare
                htmlFor="modalCode"
                className="block text-sm font-medium text-foreground-secondary mb-1"
              >
                {t("Anonymous Code")}
              </Label>
              <Input
                id="modalCode"
                name="code"
                placeholder={t("Enter your code")}
                maxLength={6}
                required
              />
              <p className="text-xs mt-1 text-foreground-muted">
                {t("This will replace your current anonymous session")}
              </p>
            </div>
          </div>
          <div className="modal-footer-lg px-6 pt-4 border-t border-border flex justify-end gap-2">
            <Button type="button" variant="secondary" size="btn" onClick={() => show(false)}>
              {t("Cancel")}
            </Button>
            <Button size="btn">{t("Switch to This Code")}</Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
