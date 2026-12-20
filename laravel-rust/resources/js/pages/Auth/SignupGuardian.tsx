import { translator } from "../../i18n";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { Button } from "../../tessera/Button";

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

/** Django's `user/signup_guardian.html`: under 13 joins through a parent or guardian. */
export default function SignupGuardian({
  shell,
  guardianUrl,
  minAge,
}: {
  shell: ShellProps;
  guardianUrl: string;
  minAge: number;
}) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell} header={null}>
      <div className="max-w-md mx-auto">
        <h1 className="text-2xl font-bold text-foreground">
          {t("Join with a parent or guardian")}
        </h1>
        <p className="text-sm text-foreground-secondary mt-3">
          {t(
            "You need to be %(min_age)s or older to have your own account. A parent or guardian can add you as a companion and sign you up for sessions.",
            { min_age: String(minAge) },
          )}
        </p>
        <div className="mt-6">
          <Button href={guardianUrl} className="w-full">
            {t("Continue with a parent or guardian")}
          </Button>
        </div>
        <p
          className="text-sm text-foreground-muted mt-4 [&_a]:text-primary [&_a]:hover:underline"
          dangerouslySetInnerHTML={{
            __html: t(
              'Already have bookings? <a href="mailto:%(support_email)s">Contact us</a> for help with guardian-managed participation.',
              { support_email: escapeHtml(shell.supportEmail) },
            ),
          }}
        />
      </div>
    </Shell>
  );
}
