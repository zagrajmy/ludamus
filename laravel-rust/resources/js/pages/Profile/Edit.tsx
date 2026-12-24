import type { ProfileForm } from "../../generated/ProfileForm";
import type { ProfileSidebar } from "../../generated/ProfileSidebar";
import type { Verification } from "../../generated/Verification";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { translator, useT } from "../../i18n";
import { ProfileLayout, postForm, useUrlDialog } from "../../layouts/Profile";
import { Button } from "../../tessera/Button";
import { Dialog, dismissDialog } from "../../tessera/Dialog";
import { Field } from "../../tessera/Field";
import { HiddenInput, Input } from "../../tessera/Input";
import { Legend } from "../../tessera/Label";
import { ChoiceButtons } from "../../tessera/Switcher";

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
      <HiddenInput name="next" value={shell.path} />
      <fieldset>
        <Legend bare className="font-semibold text-sm mb-1">
          {t("Language")}
        </Legend>
        <p className="text-sm text-foreground-secondary mb-3">
          {t("Used for this site in this browser and for the messages we send you.")}
        </p>
        <ChoiceButtons
          name="language"
          selected={shell.locale}
          choices={languages.map((language) => ({
            value: language.code,
            lang: language.code,
            label: (
              <>
                <span aria-hidden="true">{language.flag}</span>
                {language.name}
              </>
            ),
          }))}
        />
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
    <Dialog
      ref={dialog.ref}
      id="verify-email-modal"
      size="md"
      labelledBy="verify-email-modal-title"
      onClose={dialog.onClose}
    >
      <div className="px-6 pt-5 pb-4">
        <h2 id="verify-email-modal-title" className="font-semibold text-foreground">
          {t("Verify email address")}
        </h2>
        <p className="mt-1 font-medium text-foreground break-all" data-ph-mask="">
          {verification.email}
        </p>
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
              data-ph-mask=""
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
        <div className="modal-footer flex flex-wrap justify-end gap-2 border-t border-border px-6 pt-3">
          <Button
            type="button"
            variant="secondary"
            fullWidthMobile={false}
            onClick={() => {
              if (dialog.ref.current !== null) dismissDialog(dialog.ref.current);
            }}
          >
            {t("Close")}
          </Button>
          <Button fullWidthMobile={false}>
            {verification.sent ? t("Resend email") : t("Send email")}
          </Button>
        </div>
      </form>
    </Dialog>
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
          required
          help={t(
            "Your public display name that others will see. This can be a nickname and does not need to be your legal name.",
          )}
          error={form.nameError ?? undefined}
        >
          <Input defaultValue={form.name} />
        </Field>
        <Field
          name="email"
          label={t("email address")}
          error={form.emailError ?? undefined}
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
        >
          <Input type="email" defaultValue={form.email} />
        </Field>
        <Field
          name="discord_username"
          label={t("Discord username")}
          help={t("Your Discord username for session coordination")}
          error={form.discordUsernameError ?? undefined}
        >
          <Input maxLength={150} defaultValue={form.discordUsername} />
        </Field>
        <Button>{t("Save")}</Button>
      </form>
      {verification !== null && <VerifyDialog verification={verification} dialog={verifyDialog} />}
      <LanguageSwitcher shell={shell} t={t} />
    </ProfileLayout>
  );
}
