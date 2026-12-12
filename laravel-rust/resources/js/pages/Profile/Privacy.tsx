import { useEffect } from "react";

import type { AgeAnswer } from "../../generated/AgeAnswer";
import type { ProfileSidebar } from "../../generated/ProfileSidebar";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import { chartBarOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { ProfileLayout } from "../../layouts/Profile";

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
        <a href="/crowd/profile/privacy/age/" className="btn btn-secondary">
          <span className="btn-label">{t("Update age range")}</span>
        </a>
      </div>
      <h2 className="flex items-center gap-1.5 font-semibold text-sm mb-1">
        <Icon icon={chartBarOutline} className="w-4 h-4" />
        {t("Analytics")}
      </h2>
      <p className="text-sm text-foreground-muted">
        {optional
          ? t(
              "Analytics are not configured on this server. Nothing is collected, so there is nothing to decide here.",
            )
          : t(
              "Analytics and session recordings are available only to people aged 16 or older who choose to enable them.",
            )}
      </p>
    </ProfileLayout>
  );
}
