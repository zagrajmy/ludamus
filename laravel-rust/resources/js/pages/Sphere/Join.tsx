import { Form } from "@inertiajs/react";

import type { JoinPage } from "../../generated/JoinPage";

import { translator } from "../../i18n";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { Button } from "../../tessera/Button";
import { roleCopy } from "./Team";

/** Django's `sphere/join.html`: what an invitation link offers, and the way to accept it. */
export default function Join({ shell, page }: { shell: ShellProps; page: JoinPage }) {
  const { t } = translator(shell.locale);
  let body;
  if (page.memberRole) {
    body = (
      <>
        <p className="text-sm text-foreground-secondary mt-3">
          {t("You're already on this sphere's team (%(role)s).", {
            role: roleCopy(t, page.memberRole).label,
          })}
        </p>
        {page.offeredRole && (
          <p className="text-sm text-foreground-muted mt-2">
            {t("This link still works. Send it to the person you're inviting.")}
          </p>
        )}
        <div className="mt-6">
          <Button href="/multiverse/panel/team/" variant="secondary">
            {t("Go to the team")}
          </Button>
        </div>
      </>
    );
  } else if (!page.offeredRole) {
    body = (
      <p className="text-sm text-foreground-secondary mt-3">
        {t(
          "This invitation link no longer works. It was used, withdrawn, or has expired. Ask the person who sent it for a new one.",
        )}
      </p>
    );
  } else {
    const role = roleCopy(t, page.offeredRole);
    body = (
      <>
        <p className="text-sm text-foreground-secondary mt-1">
          {page.invitedBy
            ? t("%(name)s invited you to this sphere's team.", { name: page.invitedBy })
            : t("You're invited to this sphere's team.")}
        </p>
        <p className="text-sm font-medium text-foreground mt-4">{role.label}</p>
        <p className="text-sm text-foreground-muted mt-1">{role.duty}</p>
        {page.joiningAs ? (
          <>
            <p className="text-sm text-foreground-muted mt-4" data-ph-no-capture="">
              {t("You'll join as %(name)s.", { name: page.joiningAs })}
            </p>
            <Form method="post" action={shell.path} className="mt-6">
              <Button size="btn" className="w-full">
                {t("Join the team")}
              </Button>
            </Form>
          </>
        ) : (
          <div className="mt-6">
            <Button href={page.loginUrl} size="btn" className="w-full">
              {t("Log in to join")}
            </Button>
          </div>
        )}
      </>
    );
  }
  return (
    <Shell shell={shell} header={null}>
      <div className="max-w-md mx-auto">
        <div className="card">
          <div className="card-body px-6 py-8 sm:px-8 text-center">
            <h1 className="text-2xl font-bold text-foreground">{page.sphereName}</h1>
            {body}
          </div>
        </div>
      </div>
    </Shell>
  );
}
