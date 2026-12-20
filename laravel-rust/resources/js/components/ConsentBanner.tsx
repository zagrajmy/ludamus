import { useT } from "../i18n";
import { chooseConsent, reopenConsent, useConsent } from "../prologue";
import { Button, Pressable } from "../tessera/Button";

/** Django's `consent-copy.html`: the one explainer the banner and the Privacy tab share. */
export function ConsentCopy() {
  const { t } = useT();
  const more = t('More in the <a href="%(privacy_url)s">Privacy Policy</a>.', {
    privacy_url: "/privacy-policy/",
  });
  return (
    <p className="text-sm text-foreground-secondary [&_a]:text-primary [&_a]:hover:underline text-balance">
      {t("Cookies and session recordings help us see what to fix.")}{" "}
      <span dangerouslySetInnerHTML={{ __html: more }} />
    </p>
  );
}

/** A control that shows the banner again; hidden once the browser says this person cannot opt in. */
export function ConsentReopen({ className, label }: { className: string; label: string }) {
  const { state } = useConsent();
  if (state === "ineligible") return null;
  return (
    <Pressable className={className} onClick={reopenConsent}>
      {label}
    </Pressable>
  );
}

/**
 * Django's `consent-banner.html`: a sticky zero-height host at the end of the page scroller, so
 * scrolling over the card chains into the page, with the card hidden until the browser has read
 * the stored choice and found none.
 */
export function ConsentBanner() {
  const { t } = useT();
  const { bannerHidden } = useConsent();
  return (
    <div
      className="pointer-events-none sticky bottom-(--toolbar-cover) z-70 h-0 shrink-0"
      data-consent-host
    >
      <section
        id="consent-banner"
        className="consent-banner pointer-events-auto absolute bottom-3 left-3 right-3 sm:bottom-4 sm:left-4 sm:right-auto sm:max-w-sm rounded-2xl border border-border bg-bg-secondary/95 backdrop-blur-lg shadow-lg"
        aria-label={t("Cookie consent")}
        hidden={bannerHidden}
      >
        <div className="p-4 flex flex-col gap-3">
          <div className="flex items-start gap-2.5">
            <span className="text-xl leading-none translate-y-[-.25px] shrink-0" aria-hidden="true">
              🍪
            </span>
            <ConsentCopy />
          </div>
          <div className="flex flex-row justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              fullWidthMobile={false}
              data-consent-choice="declined"
              onClick={() => chooseConsent("declined")}
            >
              {t("No cookies!")}
            </Button>
            <Button
              type="button"
              fullWidthMobile={false}
              data-consent-choice="accepted"
              onClick={() => chooseConsent("accepted")}
            >
              {t("Cool")}
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
