import { router } from "@inertiajs/react";
import { useState } from "react";

import type { OfferClaimPage } from "../generated/OfferClaimPage";

import { ConfirmDialog } from "../components/ConfirmDialog";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

/** Django's `event/offer_claim.html`: a held seat, claimed or declined from its token link. */
export default function OfferClaim({ shell, page }: { shell: ShellProps; page: OfferClaimPage }) {
  const { t } = translator(shell.locale);
  const [declining, setDeclining] = useState(false);
  return (
    <Shell shell={shell}>
      <div className="max-w-2xl mx-auto w-full space-y-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-foreground">{t("Claim your spot")}</h1>
          <p className="mt-1 text-foreground-muted">{t("A seat is waiting for you")}</p>
        </div>
        <section className="card" aria-labelledby="offer-session">
          <div className="card-body space-y-4">
            <h2 id="offer-session" className="text-lg font-semibold text-foreground">
              {page.sessionTitle}
            </h2>
            <p className="text-foreground">
              {t(
                "A seat is being held for you. Claim it before the deadline below or it will be released.",
              )}
            </p>
            <p className="text-foreground">
              <strong>{t("Claim by:")}</strong> {page.deadline}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => router.post(window.location.pathname)}
              >
                <span className="btn-label">{t("Claim my spot")}</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                data-ph-no-capture
                onClick={() => setDeclining(true)}
              >
                <span className="btn-label">{t("Decline offer")}</span>
              </button>
            </div>
          </div>
        </section>
      </div>
      <ConfirmDialog
        open={declining}
        message={t("Decline this offer? The held seat will be released.")}
        labels={{ title: t("Decline offer"), cancel: t("Cancel"), confirm: t("Decline offer") }}
        onClose={() => setDeclining(false)}
        onConfirm={() => router.post(window.location.pathname.replace(/claim\/$/, "decline/"))}
      />
    </Shell>
  );
}
