import type { AgeAnswer } from "../../generated/AgeAnswer";
import type { SignupErrors } from "../../generated/SignupErrors";

import { translator } from "../../i18n";
import { postForm } from "../../layouts/Profile";
import { Shell, type ShellProps } from "../../layouts/Shell";

const input =
  "w-full border border-border rounded-lg px-4 py-2 bg-bg-secondary focus:outline-none focus:ring-2 focus:ring-primary";

/** Django's `user/signup_age.html`: a first sign-in names itself and answers its age range. */
export default function SignupAge({
  shell,
  name,
  token,
  chosen,
  errors,
}: {
  shell: ShellProps;
  name: string;
  token: string;
  chosen: AgeAnswer | null;
  errors: SignupErrors;
}) {
  const { t } = translator(shell.locale);
  const choices: [AgeAnswer, string][] = [
    ["16_plus", t("16 or older")],
    ["13_15", t("13–15")],
    ["under_13", t("Under 13")],
  ];
  const nameHelp = errors.name === null ? "id_name_help" : "id_name_help id_name_error";
  return (
    <Shell shell={shell} header={null}>
      <div className="max-w-md mx-auto">
        <h1 className="text-2xl font-bold text-foreground">{t("Create your account")}</h1>
        <p className="text-sm text-foreground-secondary mt-3">
          {t("Choose the name others will see, then confirm your age range.")}
        </p>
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
        <form
          method="post"
          action="/crowd/auth0/signup/age"
          className="mt-6 space-y-4"
          data-ph-no-capture
          onSubmit={postForm}
        >
          <div>
            <label
              htmlFor="id_name"
              className="block text-sm font-medium text-foreground-secondary mb-1"
            >
              {t("Display name")}
            </label>
            <input
              id="id_name"
              name="name"
              type="text"
              maxLength={255}
              defaultValue={name}
              aria-invalid={errors.name === null ? undefined : true}
              aria-describedby={nameHelp}
              className={input}
            />
            <p id="id_name_help" className="mt-1 text-xs text-foreground-muted">
              {t(
                "How others see you on sessions and your profile. A nickname is fine — not an email address.",
              )}
            </p>
            {errors.name !== null && (
              <p id="id_name_error" className="mt-1 text-sm text-danger">
                {errors.name}
              </p>
            )}
          </div>
          <fieldset aria-describedby={errors.age_band === null ? undefined : "id_age_band_error"}>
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
            {errors.age_band !== null && (
              <p id="id_age_band_error" className="mt-1 text-sm text-danger">
                {errors.age_band}
              </p>
            )}
          </fieldset>
          <input type="hidden" name="confirmation_token" value={token} />
          <button type="submit" className="btn btn-primary w-full">
            <span className="btn-label">{t("Continue")}</span>
          </button>
        </form>
        <p
          className="text-xs text-foreground-muted mt-6 [&_a]:text-primary [&_a]:hover:underline"
          dangerouslySetInnerHTML={{
            __html: t(
              'By creating an account you accept the <a href="%(terms_url)s">Terms of Service</a>. The <a href="%(privacy_url)s">Privacy Policy</a> explains how we use your data.',
              { terms_url: "/terms-of-service/", privacy_url: "/privacy-policy/" },
            ),
          }}
        />
      </div>
    </Shell>
  );
}
