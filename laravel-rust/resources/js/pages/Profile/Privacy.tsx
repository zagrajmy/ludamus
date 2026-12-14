import { useEffect } from "react";

import type { AgeAnswer } from "../../generated/AgeAnswer";
import type { ProfileSidebar } from "../../generated/ProfileSidebar";
import type { ShellProps } from "../../layouts/Shell";

import { ConsentCopy, ConsentReopen } from "../../components/ConsentBanner";
import { Icon } from "../../components/Icon";
import { chartBarOutline } from "../../components/icons";
import { translator, useT } from "../../i18n";
import { ProfileLayout } from "../../layouts/Profile";
import { useConsent } from "../../prologue";

/** Django's `prologue.ts` purge: under 16 or unconfirmed, no analytics identity survives. */
function purgeAnalytics() {
  for (const cookie of document.cookie.split(";")) {
    const name = cookie.split("=")[0]?.trim() ?? "";
    if (name.startsWith("ph_")) {
      document.cookie = `${name}=; Max-Age=0; Path=/`;
    }
  }
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith("ph_")) window.localStorage.removeItem(key);
    }
  } catch {
    // NOTE: private windows refuse storage; there is nothing stored to purge then.
  }
}

/** The choice lives in this browser, not on the server, so only the browser can name it. */
function ConsentState() {
  const { t } = useT();
  const { state } = useConsent();
  if (state === undefined) return <strong />;
  if (state === "accepted") return <strong>{t("analytics allowed")}</strong>;
  if (state === null) return <strong>{t("not decided yet")}</strong>;
  return <strong>{t("analytics declined")}</strong>;
}

/** Django's `user/user/privacy.html`: the age range and what it allows. */
export default function Privacy({
  shell,
  sidebar,
  age,
}: {
  shell: ShellProps;
  sidebar: ProfileSidebar;
  age: AgeAnswer;
}) {
  const { t } = translator(shell.locale);
  const optional = age === "16_plus";
  useEffect(() => {
    if (!optional) purgeAnalytics();
  }, [optional]);
  let summary;
  if (optional) {
    summary = t(
      "Your age range is 16 or older. Optional features still need your separate opt-in.",
    );
  } else if (age === "13_15") {
    summary = t(
      "Your age range is 13–15. Optional analytics, recordings and promotional emails are off.",
    );
  } else {
    summary = t(
      "Your age range is not confirmed. Optional analytics, recordings and promotional emails stay off; your bookings still work.",
    );
  }
  return (
    <ProfileLayout shell={shell} sidebar={sidebar} title={t("Privacy")} closeUrl="/crowd/profile/">
      <h2 className="font-semibold text-sm mb-1">{t("Age range")}</h2>
      <p className="text-sm text-foreground-secondary">{summary}</p>
      <div className="mt-3 mb-6">
        <a href="/crowd/profile/privacy/age/" className="btn btn-secondary px-4 py-2 text-sm">
          <span className="btn-label">{t("Update age range")}</span>
        </a>
      </div>
      <h2 className="flex items-center gap-1.5 font-semibold text-sm mb-1">
        <Icon icon={chartBarOutline} className="w-4 h-4" />
        {t("Analytics")}
      </h2>
      {shell.posthog === null ? (
        <p className="text-sm text-foreground-muted">
          {optional
            ? t(
                "Analytics are not configured on this server. Nothing is collected, so there is nothing to decide here.",
              )
            : t(
                "Analytics and session recordings are available only to people aged 16 or older who choose to enable them.",
              )}
        </p>
      ) : (
        <>
          <ConsentCopy />
          <p className="text-sm mt-3">
            {t("Your current choice:")} <ConsentState />
          </p>
          <p className="text-xs text-foreground-muted mt-1">
            {t(
              "The choice is stored only in this browser — on another device or after clearing site data you will be asked again.",
            )}
          </p>
          <div className="mt-4">
            <ConsentReopen
              className="btn btn-secondary px-4 py-2 text-sm"
              label={t("Change your choice")}
            />
          </div>
        </>
      )}
    </ProfileLayout>
  );
}
