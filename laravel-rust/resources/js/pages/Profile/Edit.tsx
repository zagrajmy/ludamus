import type { ProfileForm } from "../../generated/ProfileForm";
import type { ProfileSidebar } from "../../generated/ProfileSidebar";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { translator } from "../../i18n";
import { INPUT, ProfileLayout, postForm } from "../../layouts/Profile";

function Field({
  name,
  label,
  value,
  error,
  help,
  type = "text",
  required = false,
  maxLength,
}: {
  name: string;
  label: string;
  value: string;
  error: string | null;
  help?: string;
  type?: "text" | "email";
  required?: boolean;
  maxLength?: number;
}) {
  const id = `id_${name}`;
  const described = [
    error !== null ? `${id}_error` : "",
    help !== undefined ? `${id}_helptext` : "",
  ]
    .filter((part) => part !== "")
    .join(" ");
  return (
    <div className="mb-4">
      <label htmlFor={id} className="block text-sm font-medium text-foreground-secondary mb-1">
        {label}
      </label>
      <input
        id={id}
        name={name}
        type={type}
        defaultValue={value}
        required={required}
        maxLength={maxLength}
        aria-invalid={error !== null}
        aria-describedby={described === "" ? undefined : described}
        className={INPUT}
      />
      {error !== null && (
        <p id={`${id}_error`} className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
      {help !== undefined && (
        <p id={`${id}_helptext`} className="mt-1 text-xs text-foreground-muted">
          {help}
        </p>
      )}
    </div>
  );
}

/** Django's `components/language_switcher.html`: a plain post, so the whole page reloads in
 * the chosen language. */
function LanguageSwitcher({ shell, t }: { shell: ShellProps; t: (msgid: string) => string }) {
  const languages = [
    { code: "en", name: "English" },
    { code: "pl", name: "Polski" },
  ] as const;
  return (
    <form method="post" action="/language/" className="mt-8 pt-6 border-t border-border">
      <CsrfField />
      <input type="hidden" name="next" value={shell.path} />
      <fieldset>
        <legend className="font-semibold text-sm mb-1">{t("Language")}</legend>
        <p className="text-sm text-foreground-secondary mb-3">
          {t("Used for this site in this browser and for the messages we send you.")}
        </p>
        <div className="flex flex-wrap gap-2">
          {languages.map((language) => (
            <button
              key={language.code}
              type="submit"
              name="language"
              value={language.code}
              lang={language.code}
              aria-pressed={shell.locale === language.code}
              className="btn btn-secondary aria-pressed:border-primary aria-pressed:text-primary"
            >
              {language.name}
            </button>
          ))}
        </div>
      </fieldset>
    </form>
  );
}

/** Django's `user/user/edit.html`: the display name, email and Discord username. */
export default function Edit({
  shell,
  sidebar,
  form,
  next,
}: {
  shell: ShellProps;
  sidebar: ProfileSidebar;
  form: ProfileForm;
  next: string | null;
  open: boolean;
}) {
  const { t } = translator(shell.locale);
  const action =
    next === null ? "/crowd/profile/" : `/crowd/profile/?next=${encodeURIComponent(next)}`;
  return (
    <ProfileLayout
      shell={shell}
      sidebar={sidebar}
      title={t("Personal Information")}
      closeUrl="/crowd/profile/"
    >
      <form id="personal" action={action} method="post" onSubmit={postForm}>
        <Field
          name="name"
          label={t("Display name")}
          value={form.name}
          error={form.nameError}
          required
          help={t(
            "Your public display name that others will see. This can be a nickname and does not need to be your legal name.",
          )}
        />
        <Field
          name="email"
          type="email"
          label={t("email address")}
          value={form.email}
          error={form.emailError}
        />
        <Field
          name="discord_username"
          label={t("Discord username")}
          value={form.discordUsername}
          error={form.discordUsernameError}
          maxLength={150}
          help={t("Your Discord username for session coordination")}
        />
        <button type="submit" className="btn btn-primary">
          <span className="btn-label">{t("Save")}</span>
        </button>
      </form>
      <LanguageSwitcher shell={shell} t={t} />
    </ProfileLayout>
  );
}
