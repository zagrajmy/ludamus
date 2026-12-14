import { Icon } from "../components/Icon";
import {
  arrowLeftOutline,
  arrowRightOnRectangleOutline,
  lockClosedOutline,
} from "../components/icons";
import { StatusHero } from "../components/StatusHero";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

/** Django's `user/login_required.html`: where a visitor to a signed-in page lands. */
export default function LoginRequired({ shell, login }: { shell: ShellProps; login: string }) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell}>
      <div className="flex-1 flex items-center justify-center">
        <div className="max-w-md mx-auto px-4">
          <StatusHero
            icon={lockClosedOutline}
            iconColor="text-primary"
            heading={t("Login Required")}
            lead={t("You need to be logged in to access this page.")}
          />
          <div className="flex flex-col sm:flex-row items-start gap-3">
            <a href={login} className="btn btn-primary">
              <Icon icon={arrowRightOnRectangleOutline} className="w-5 h-5" />
              {t("Log in")}
            </a>
            <a href="/" className="btn btn-secondary">
              <Icon icon={arrowLeftOutline} className="w-5 h-5" />
              {t("Back to Home")}
            </a>
          </div>
        </div>
      </div>
    </Shell>
  );
}
