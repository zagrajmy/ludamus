import type { AgeAnswer } from "../../generated/AgeAnswer";
import type { ProfileSidebar } from "../../generated/ProfileSidebar";
import type { ShellProps } from "../../layouts/Shell";

import { translator } from "../../i18n";
import { ProfileLayout, postForm } from "../../layouts/Profile";
import { Button } from "../../tessera/Button";
import { FieldError, FieldScope } from "../../tessera/Field";
import { HiddenInput } from "../../tessera/Input";
import { Legend } from "../../tessera/Label";
import { ChoiceList, ChoiceOption } from "../../tessera/Radio";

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
            data-ph-no-capture
            onSubmit={postForm}
          >
            <HiddenInput name="age_band" value="under_13" />
            <HiddenInput name="confirm" value="disable" />
            <Button variant="danger">{t("Disable my account")}</Button>
            <Button href="/crowd/profile/privacy/age/" variant="secondary">
              {t("Choose again")}
            </Button>
          </form>
        </div>
      ) : (
        <form
          method="post"
          action="/crowd/profile/privacy/age/"
          className="mt-6 space-y-4"
          data-ph-no-capture
          onSubmit={postForm}
        >
          <fieldset aria-describedby={error !== null ? "id_age_band_error" : undefined}>
            <Legend required={chosen === null}>{t("Age range")}</Legend>
            <ChoiceList>
              {choices.map(([value, label], at) => (
                <ChoiceOption
                  key={value}
                  type="radio"
                  id={`id_age_band_${at}`}
                  name="age_band"
                  value={value}
                  defaultChecked={chosen === value}
                >
                  {label}
                </ChoiceOption>
              ))}
            </ChoiceList>
            <FieldScope name="age_band" error={error ?? undefined}>
              <FieldError />
            </FieldScope>
          </fieldset>
          <Button>{t("Continue")}</Button>
        </form>
      )}
    </ProfileLayout>
  );
}
