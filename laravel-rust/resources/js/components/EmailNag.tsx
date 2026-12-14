import { useState } from "react";

import type { EmailNag as Kind } from "../generated/EmailNag";

import { useT } from "../i18n";
import { Icon } from "./Icon";
import { envelopeOutline } from "./icons";

const DISMISS_COOKIE_MAX_AGE_S = 7 * 24 * 60 * 60;

/**
 * Django's `email-verification-banner.html`: the nag shown while the signed-in person's email
 * is unverified. "Later" puts it off with a cookie, as Django's `actions.ts` does.
 */
export function EmailNag({ kind }: { kind: Kind }) {
  const { t } = useT();
  const [dismissed, setDismissed] = useState(false);
  const dismiss = () => {
    setDismissed(true);
    // NOTE: where the Cookie Store API is missing (iOS Safari before 18.4) the nag is put off
    // for this page only and comes back on the next.
    void globalThis.cookieStore?.set({
      expires: Date.now() + DISMISS_COOKIE_MAX_AGE_S * 1000,
      name: "hide_email_verification_banner",
      path: "/",
      sameSite: "lax",
      value: "1",
    });
  };
  return (
    <section
      id="email-verification-banner"
      className="max-sm:[body:has(#consent-banner:not([hidden]))_&]:hidden fixed z-40 bottom-3 left-3 right-3 max-sm:[body:has([data-parley-root])_&]:bottom-18 sm:bottom-4 sm:left-1/2 sm:right-auto sm:w-full sm:max-w-sm sm:-translate-x-1/2 sm:[body:has(.parley-frame:not([hidden]))_&]:left-4 sm:[body:has(.parley-frame:not([hidden]))_&]:translate-x-0 rounded-2xl border border-border bg-bg-secondary/95 backdrop-blur-lg shadow-lg"
      aria-label={t("Email verification")}
      hidden={dismissed}
    >
      <div className="p-4 flex flex-col gap-3">
        <div className="flex items-start gap-2.5">
          <Icon icon={envelopeOutline} className="w-5 h-5 shrink-0 mt-0.5 text-primary" />
          <p className="text-sm text-foreground-secondary text-balance">
            {kind === "verify"
              ? t("Verify your email address so waitlist offers and other notifications reach you.")
              : t("Add an email address so waitlist offers and other notifications reach you.")}
          </p>
        </div>
        <div className="flex flex-row justify-end gap-2">
          <button type="button" className="btn btn-secondary px-4 py-2 text-sm" onClick={dismiss}>
            <span className="btn-label">{t("Later")}</span>
          </button>
          <a href="/crowd/profile/#personal" className="btn btn-primary px-4 py-2 text-sm">
            <span className="btn-label">{t("Go to profile")}</span>
          </a>
        </div>
      </div>
    </section>
  );
}
