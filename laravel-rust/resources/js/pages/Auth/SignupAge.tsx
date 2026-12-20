import type { AgeAnswer } from "../../generated/AgeAnswer";
import type { SignupErrors } from "../../generated/SignupErrors";

import { translator } from "../../i18n";
import { postForm } from "../../layouts/Profile";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { Button } from "../../tessera/Button";
import { Field, FieldError, FieldScope } from "../../tessera/Field";
import { HiddenInput, Input } from "../../tessera/Input";
import { Legend } from "../../tessera/Label";
import { ChoiceList, ChoiceOption } from "../../tessera/Radio";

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
          <Field
            name="name"
            label={t("Display name")}
            help={t(
              "How others see you on sessions and your profile. A nickname is fine — not an email address.",
            )}
            error={errors.name ?? undefined}
          >
            <Input maxLength={255} defaultValue={name} />
          </Field>
          <fieldset aria-describedby={errors.age_band === null ? undefined : "id_age_band_error"}>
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
            <FieldScope name="age_band" error={errors.age_band ?? undefined}>
              <FieldError />
            </FieldScope>
          </fieldset>
          <HiddenInput name="confirmation_token" value={token} />
          <Button className="w-full">{t("Continue")}</Button>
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
