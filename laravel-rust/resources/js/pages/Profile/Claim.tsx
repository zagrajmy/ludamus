import type { Claimable } from "../../generated/Claimable";

import { Avatar } from "../../components/Avatar";
import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import { checkCircleOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { Pressable } from "../../tessera/Button";

/** Django's `user/claim.html`: a companion's profile, offered to whoever opened the link. */
export default function Claim({
  shell,
  claimable,
  token,
}: {
  shell: ShellProps;
  claimable: Claimable;
  token: string;
}) {
  const { t } = translator(shell.locale);
  const manager = claimable.managerName;
  return (
    <Shell shell={shell} header={null}>
      <div className="max-w-md mx-auto">
        <div className="card">
          <div className="card-body px-6 py-8 sm:px-8 text-center">
            <div className="flex justify-center" aria-hidden="true">
              <Avatar name={claimable.name} url={null} size="size-16" />
            </div>
            <h1 className="text-2xl font-bold text-foreground mt-4" data-ph-mask="">
              {claimable.name}
            </h1>
            <p className="text-sm text-foreground-muted mt-1" data-ph-mask="">
              {t("%(manager)s invited you to take over this profile", { manager })}
            </p>
            <form method="post" action={`/crowd/claim/${token}/`} className="mt-6">
              <CsrfField />
              <Pressable type="submit" className="btn btn-primary w-full">
                {t("Sign in and claim")}
              </Pressable>
            </form>
            <ul className="mt-6 space-y-2 text-left text-sm text-foreground-muted">
              <li className="flex gap-2">
                <Icon icon={checkCircleOutline} className="w-4 h-4 shrink-0 mt-0.5 text-success" />
                <span>{t("Your event sign-ups stay with you")}</span>
              </li>
              <li className="flex gap-2">
                <Icon icon={checkCircleOutline} className="w-4 h-4 shrink-0 mt-0.5 text-success" />
                <span data-ph-mask="">
                  {t("It becomes your own account — %(manager)s no longer manages it", { manager })}
                </span>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </Shell>
  );
}
