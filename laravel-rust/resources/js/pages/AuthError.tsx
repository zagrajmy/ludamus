import { Icon } from "../components/Icon";
import {
  arrowLeftOutline,
  arrowRightOnRectangleOutline,
  exclamationTriangleOutline,
} from "../components/icons";
import { StatusHero } from "../components/StatusHero";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

/** Django's `user/auth_error.html`: where the login callback sends a sign-in AuthKit reports as failed. */
export default function AuthError({
  shell,
  login,
  tracking,
}: {
  shell: ShellProps;
  login: string;
  tracking: string;
}) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell}>
      <div className="flex-1 flex items-center justify-center">
        <div className="max-w-md mx-auto px-4">
          <StatusHero
            icon={exclamationTriangleOutline}
            iconColor="text-primary"
            heading={t("Login failed")}
            lead={t(
              "Something interrupted the login. This can happen after going back to an old login page, waiting too long, or when your browser blocks cookies. Trying again usually helps.",
            )}
          />
          <div className="flex flex-col sm:flex-row items-start gap-3">
            <a href={login} className="btn btn-primary">
              <Icon icon={arrowRightOnRectangleOutline} className="w-5 h-5" />
              {t("Log in again")}
            </a>
            <a href="/" className="btn btn-secondary">
              <Icon icon={arrowLeftOutline} className="w-5 h-5" />
              {t("Back to Home")}
            </a>
          </div>
          {tracking !== "" && (
            <p className="mt-6 text-xs text-foreground-muted">
              {t("Error ID")}: {tracking}
            </p>
          )}
        </div>
      </div>
    </Shell>
  );
}
