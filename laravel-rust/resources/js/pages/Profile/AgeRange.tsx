import type { AgeAnswer } from "../../generated/AgeAnswer";
import type { ProfileSidebar } from "../../generated/ProfileSidebar";
import type { ShellProps } from "../../layouts/Shell";

import { translator } from "../../i18n";
import { ProfileLayout, postForm } from "../../layouts/Profile";

/** Django's `user/user/age_range.html`: the age range, with a second step for under 13. */
export default function AgeRange({
  shell,
  sidebar,
  chosen,
  error,
  confirmDisable,
}: {
  shell: ShellProps;
  sidebar: ProfileSidebar;
  chosen: AgeAnswer | null;
  error: string | null;
  confirmDisable: boolean;
}) {
  const { t } = translator(shell.locale);
  const choices: [AgeAnswer, string][] = [
    ["16_plus", t("16 or older")],
    ["13_15", t("13–15")],
    ["under_13", t("Under 13")],
  ];
  return (
    <ProfileLayout
      shell={shell}
      sidebar={sidebar}
      title={t("Confirm your age range")}
      closeUrl="/crowd/profile/privacy/"
      height="full"
    >
      <p className="text-sm text-foreground-secondary mt-3">
        {t(
          "You can have your own account from age 13. Younger children join as a parent's or guardian's companions.",
        )}
      </p>
      <p className="text-sm text-foreground-secondary mt-3">
        {t(
          "If you are 13–15, you can manage your bookings yourself. Optional analytics, session recordings and promotional emails stay off.",
        )}
      </p>
      <p className="text-xs text-foreground-muted mt-2">
        {t("We save only your age range, not your date of birth.")}
      </p>
      <p className="text-sm text-foreground-secondary mt-3">
        {t(
          "Choosing Under 13 disables independent sign-in. Contact us if you already have bookings.",
        )}
      </p>
      {confirmDisable ? (
        <div className="mt-6 rounded-xl border border-danger-light bg-danger-bg p-4" role="alert">
          <h2 className="font-semibold text-sm text-foreground">{t("Disable your account?")}</h2>
          <p className="text-sm text-foreground-secondary mt-2">
            {t(
              "You chose Under 13. Your account will be disabled and you will be signed out. Only support can turn it back on.",
            )}
          </p>
          <form
            method="post"
            action="/crowd/profile/privacy/age/"
            className="mt-4 flex flex-wrap gap-3"
            onSubmit={postForm}
          >
            <input type="hidden" name="age_band" value="under_13" />
            <input type="hidden" name="confirm" value="disable" />
            <button type="submit" className="btn btn-danger px-4 py-2 text-sm">
              {t("Disable my account")}
            </button>
            <a href="/crowd/profile/privacy/age/" className="btn btn-secondary px-4 py-2 text-sm">
              {t("Choose again")}
            </a>
          </form>
        </div>
      ) : (
        <form
          method="post"
          action="/crowd/profile/privacy/age/"
          className="mt-6 space-y-4"
          onSubmit={postForm}
        >
          <fieldset aria-describedby={error !== null ? "age_band_error" : undefined}>
            <legend className="block text-sm font-medium text-foreground-secondary mb-2">
              {t("Age range")}
            </legend>
            {choices.map(([value, label]) => (
              <label key={value} className="flex items-center gap-2 py-1 text-sm">
                <input
                  type="radio"
                  name="age_band"
                  value={value}
                  required
                  defaultChecked={chosen === value}
                />
                {label}
              </label>
            ))}
            {error !== null && (
              <p id="age_band_error" className="mt-1 text-sm text-danger">
                {error}
              </p>
            )}
          </fieldset>
          <button type="submit" className="btn btn-primary px-4 py-2 text-sm">
            <span className="btn-label">{t("Continue")}</span>
          </button>
        </form>
      )}
    </ProfileLayout>
  );
}
