import { Link } from "@inertiajs/react";

import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import { usersOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { Pressable } from "../../tessera/Button";

/** Django's `user/user/party_join.html`: who invites, and a button that joins their party. */
export default function PartyJoin({
  shell,
  name,
  leader,
}: {
  shell: ShellProps;
  name: string;
  leader: string;
}) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell} header={null}>
      <div className="max-w-md mx-auto">
        <div className="card">
          <div className="card-body px-6 py-8 sm:px-8 text-center">
            <div
              className="size-16 rounded-full mx-auto flex items-center justify-center bg-bg-tertiary text-foreground-secondary"
              aria-hidden="true"
            >
              <Icon icon={usersOutline} className="w-7 h-7" />
            </div>
            <h1 className="text-2xl font-bold text-foreground mt-4">
              {name || t("%(leader)s's party", { leader })}
            </h1>
            <p className="text-sm text-foreground-muted mt-1">
              {t("%(leader)s invited you to their party", { leader })}
            </p>
            {/* NOTE: the page serves GET and POST, so the form posts to itself and the token
                stays out of the markup. */}
            <form method="post" className="mt-6">
              <CsrfField />
              <Pressable type="submit" className="btn btn-primary w-full">
                {t("Join party")}
              </Pressable>
            </form>
            <Link
              href="/crowd/profile/parties/"
              className="mt-3 inline-block text-sm text-foreground-muted hover:text-foreground-secondary"
            >
              {t("Not now")}
            </Link>
            <p className="mt-6 text-left text-xs text-foreground-muted">
              {t(
                "The leader can propose session signups for the group. We ask you before each one unless you allow direct signup. You can leave anytime.",
              )}
            </p>
          </div>
        </div>
      </div>
    </Shell>
  );
}
