import { router } from "@inertiajs/react";

import type { ClaimPage } from "../generated/ClaimPage";

import { Icon } from "../components/Icon";
import { ticketMini } from "../components/icons";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

/** Django's `event/ticket-order-claim.html`: the mailed link's last step, one button. */
export default function TicketClaim({ shell, page }: { shell: ShellProps; page: ClaimPage }) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell}>
      <div className="max-w-2xl mx-auto w-full space-y-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-foreground">
            {t("Add tickets to your account")}
          </h1>
          <p className="mt-1 text-foreground-muted">
            <a
              href={`/event/${page.eventSlug}/`}
              className="underline decoration-dotted underline-offset-4 hover:decoration-solid"
            >
              {page.eventName}
            </a>
          </p>
        </div>
        <p className="text-foreground">
          {t(
            "The tickets will move to %(account)s: they'll be under My tickets, and their order link stops working for anyone else.",
            { account: page.account },
          )}
        </p>
        <button
          type="button"
          className="btn btn-primary px-4 py-2 text-sm"
          onClick={() => router.post(window.location.pathname)}
        >
          <Icon icon={ticketMini} className="w-5 h-5" />
          <span className="btn-label">{t("Add to my account")}</span>
        </button>
      </div>
    </Shell>
  );
}
