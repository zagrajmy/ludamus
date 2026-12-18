import type { ReactNode } from "react";

import type { ProfileForm } from "../../generated/ProfileForm";
import type { ProfileSidebar } from "../../generated/ProfileSidebar";
import type { Verification } from "../../generated/Verification";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { translator, useT } from "../../i18n";
import { DIALOG, INPUT, ProfileLayout, postForm, useUrlDialog } from "../../layouts/Profile";

function Field({
  name,
  label,
  value,
  error,
  help,
  type = "text",
  required = false,
  maxLength,
  labelAction,
}: {
  name: string;
  label: string;
  value: string;
  error: string | null;
  help?: string;
  type?: "text" | "email";
  required?: boolean;
  maxLength?: number;
  /** Django's `label_action_template`: a control on the label's line. */
  labelAction?: ReactNode;
}) {
  const { t } = useT();
  const id = `id_${name}`;
  const described = [
    error !== null ? `${id}_error` : "",
    help !== undefined ? `${id}_helptext` : "",
  ]
    .filter((part) => part !== "")
    .join(" ");
  return (
    <div className="mb-4">
      <div className="flex items-baseline justify-between gap-3 mb-1">
        <label
          htmlFor={id}
          className="block text-sm font-medium text-foreground-secondary first-letter:uppercase"
        >
          {label}
          {required && (
            <>
              {" "}
              <span className="text-danger" aria-hidden="true">
                *
              </span>
              <span className="sr-only">({t("required")})</span>
            </>
          )}
        </label>
        {labelAction}
      </div>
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
    { code: "pl", name: "Polski", flag: "🇵🇱" },
    { code: "en", name: "English", flag: "🇬🇧" },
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
        <div className="inline-flex items-center gap-0.5 rounded-lg p-0.5 bg-bg-tertiary">
          {languages.map((language) => (
            <button
              key={language.code}
              type="submit"
              name="language"
              value={language.code}
              lang={language.code}
              aria-pressed={shell.locale === language.code}
              className="flex items-center gap-1.5 h-8 px-3 rounded-md text-sm font-medium cursor-pointer text-foreground-muted transition-colors hover:text-foreground aria-pressed:bg-bg-secondary aria-pressed:text-foreground aria-pressed:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <span aria-hidden="true">{language.flag}</span>
              {language.name}
            </button>
          ))}
        </div>
      </fieldset>
    </form>
  );
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Django's `_email_verify_modal.html`: where the link went and how to find it. */
function VerifyDialog({
  verification,
  dialog,
}: {
  verification: Verification;
  dialog: ReturnType<typeof useUrlDialog>;
}) {
  const { t } = useT();
  const subject = t("Confirm your email address");
  return (
    <dialog
      ref={dialog.ref}
      id="verify-email-modal"
      className={DIALOG}
      aria-labelledby="verify-email-modal-title"
      onClose={dialog.onClose}
    >
      <div className="px-6 pt-5 pb-4">
        <h2 id="verify-email-modal-title" className="font-semibold text-foreground">
          {t("Verify email address")}
        </h2>
        <p className="mt-1 font-medium text-foreground break-all">{verification.email}</p>
        <div className="mt-3 space-y-3 text-sm text-foreground-secondary">
          <p>
            {verification.sent
              ? t("Click the link in your verification email.")
              : t("Send a verification email, then click the link inside.")}
          </p>
          <p
            dangerouslySetInnerHTML={{
              __html: t(
                'Search for "%(subject)s" from <span class="inline-block max-w-full break-all">%(sender)s</span>. Check spam too.',
                { subject: escapeHtml(subject), sender: escapeHtml(verification.sender) },
              ),
            }}
          />
          {verification.current !== null && (
            <p
              className="text-foreground-muted"
              dangerouslySetInnerHTML={{
                __html: t(
                  '<span class="break-all">%(current)s</span> stays active until you confirm.',
                  { current: escapeHtml(verification.current) },
                ),
              }}
            />
          )}
          {verification.gmailUrl !== null && (
            <a
              href={verification.gmailUrl}
              className="btn btn-secondary text-sm"
              target="_blank"
              rel="noopener noreferrer"
            >
              <img src="/static/icons/gmail.svg" width={20} height={15} alt="" />
              <span className="btn-label">{t("Open Gmail")}</span>
            </a>
          )}
        </div>
      </div>
      <form method="post" action="/crowd/profile/email/do/resend">
        <CsrfField />
        <div className="modal-footer flex flex-wrap justify-end gap-2 border-t border-border px-6 pt-3 pb-4">
          <button
            type="button"
            className="btn btn-secondary px-4 py-2 text-sm"
            onClick={dialog.close}
          >
            <span className="btn-label">{t("Close")}</span>
          </button>
          <button type="submit" className="btn btn-primary">
            <span className="btn-label">
              {verification.sent ? t("Resend email") : t("Send email")}
            </span>
          </button>
        </div>
      </form>
    </dialog>
  );
}

const hasErrors = (form: ProfileForm) =>
  form.nameError !== null || form.emailError !== null || form.discordUsernameError !== null;

/** Django's `user/user/edit.html`: the display name, email and Discord username. */
export default function Edit({
  shell,
  sidebar,
  form,
  next,
  open,
  verification,
}: {
  shell: ShellProps;
  sidebar: ProfileSidebar;
  form: ProfileForm;
  next: string | null;
  open: boolean;
  verification: Verification | null;
}) {
  const { t } = translator(shell.locale);
  const verifyDialog = useUrlDialog("verify-email");
  const action =
    next === null ? "/crowd/profile/" : `/crowd/profile/?next=${encodeURIComponent(next)}`;
  return (
    <ProfileLayout
      // Django's `user/user/edit.html` blanks the email nag: this is the page it sends people to.
      shell={{ ...shell, emailNag: null }}
      sidebar={sidebar}
      title={t("Personal Information")}
      closeUrl="/crowd/profile/"
      sheetId="personal"
      height={hasErrors(form) ? "full" : "half"}
      open={open}
    >
      <form action={action} method="post" onSubmit={postForm}>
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
          labelAction={
            verification !== null && (
              <a
                href="?verify-email=1"
                className="text-sm font-medium text-primary hover:underline shrink-0"
                aria-controls="verify-email-modal"
                aria-haspopup="dialog"
                onClick={(event) => {
                  event.preventDefault();
                  verifyDialog.open();
                }}
              >
                {t("Verify")}
              </a>
            )
          }
        />
        <Field
          name="discord_username"
          label={t("Discord username")}
          value={form.discordUsername}
          error={form.discordUsernameError}
          maxLength={150}
          help={t("Your Discord username for session coordination")}
        />
        <button type="submit" className="btn btn-primary px-4 py-2 text-sm">
          <span className="btn-label">{t("Save")}</span>
        </button>
      </form>
      {verification !== null && <VerifyDialog verification={verification} dialog={verifyDialog} />}
      <LanguageSwitcher shell={shell} t={t} />
    </ProfileLayout>
  );
}
