import type { PayoutsCard } from "../../generated/PayoutsCard";
import type { PlanCard } from "../../generated/PlanCard";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import {
  arrowTopRightOnSquareOutline,
  banknotesOutline,
  documentTextOutline,
  envelopeOutline,
} from "../../components/icons";
import { translator } from "../../i18n";
import { PanelLayout, type SphereChrome } from "../../layouts/Panel";

const badge = "shrink-0 rounded-full px-2.5 py-1 text-xs font-medium";

/** Django's `sphere/panel/billing.html`: the sphere's Stripe account, and its deal. */
export default function Billing({
  shell,
  chrome,
  payouts,
  plan,
  canManage,
  supportEmail,
}: {
  shell: ShellProps;
  chrome: SphereChrome;
  payouts: PayoutsCard;
  plan: PlanCard;
  canManage: boolean;
  supportEmail: string;
}) {
  const { t } = translator(shell.locale);
  const percent = plan.feePercent;
  const status = payouts.status;
  const connectLabel = status === "incomplete" ? t("Continue Stripe setup") : t("Connect Stripe");
  const payoutsText =
    status === "not_connected"
      ? t(
          "Connect Stripe to sell tickets. Stripe asks for your organization's details and a bank account for payouts; it takes about ten minutes.",
        )
      : status === "incomplete"
        ? t(
            "Stripe needs a few more details before it can take payments for you. Ticket sales stay paused until then.",
          )
        : payouts.payoutsEnabled
          ? t(
              "Payments and payouts are on. Refunds, disputes and payout dates are in your Stripe dashboard.",
            )
          : t(
              "You can sell tickets. Stripe hasn't switched payouts on yet, so the money waits in your Stripe balance until it does.",
            );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="billing"
      title={t("Plan & payouts")}
      subtitle={shell.sphereName}
    >
      <div className="panel-bleed grid grid-cols-1 gap-6 items-start lg:grid-cols-2">
        <section className="card p-6" aria-labelledby="payouts-heading">
          <div className="flex items-center justify-between gap-3">
            <h2 id="payouts-heading" className="text-lg font-semibold text-foreground">
              {t("Payouts")}
            </h2>
            {status === "active" && (
              <span className={`${badge} bg-success-bg text-success-text`}>
                {t("Stripe connected")}
              </span>
            )}
            {status === "incomplete" && (
              <span className={`${badge} bg-warning-bg text-warning-text`}>
                {t("Setup unfinished")}
              </span>
            )}
          </div>
          <p className="mt-2 text-sm text-foreground-muted">
            {t(
              "Ticket money goes straight to your sphere's own Stripe account. Zagrajmy keeps %(percent)s%% of each order; Stripe charges its processing fee from the same payment.",
              { percent },
            )}
          </p>
          <div className="mt-4 text-sm text-foreground">
            <p>{payoutsText}</p>
          </div>
          {canManage && (
            <div className="mt-5 flex flex-wrap gap-3">
              {status === "active" ? (
                <a
                  href="https://dashboard.stripe.com/"
                  target="_blank"
                  rel="noopener"
                  className="btn btn-secondary px-4 py-2 text-sm"
                >
                  <Icon icon={arrowTopRightOnSquareOutline} className="w-4 h-4" />
                  <span className="btn-label">{t("Open Stripe dashboard")}</span>
                </a>
              ) : (
                <form method="post" action="/multiverse/panel/billing/do/connect">
                  <CsrfField />
                  <button type="submit" className="btn btn-primary">
                    <Icon icon={banknotesOutline} className="w-4 h-4" />
                    <span className="btn-label">{connectLabel}</span>
                  </button>
                </form>
              )}
            </div>
          )}
        </section>
        <section className="card p-6" aria-labelledby="plan-heading">
          <div className="flex items-center justify-between gap-3">
            <h2 id="plan-heading" className="text-lg font-semibold text-foreground">
              {t("Plan")}
            </h2>
            {plan.technicalPartner && (
              <span className={`${badge} bg-success-bg text-success-text`}>
                {t("Technical Partner")}
              </span>
            )}
          </div>
          {plan.hasDeal ? (
            <>
              <p className="mt-2 text-sm text-foreground-muted">
                {plan.technicalPartner
                  ? t(
                      "We run the technical side of your convention with you and are there on the day.",
                    )
                  : t("Your sphere has terms agreed with the Zagrajmy team.")}
              </p>
              <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
                <dt className="text-foreground-muted">{t("Ticket fee")}</dt>
                <dd className="text-foreground tabular-nums">
                  {t("%(percent)s%% of each order", { percent })}
                </dd>
                {plan.yearlyPrice && (
                  <>
                    <dt className="text-foreground-muted">{t("Fixed price")}</dt>
                    <dd className="text-foreground tabular-nums">
                      {t("%(price)s a year", { price: plan.yearlyPrice })}
                    </dd>
                  </>
                )}
                {plan.paidUntil && (
                  <>
                    <dt className="text-foreground-muted">{t("Valid until")}</dt>
                    <dd className="text-foreground">{plan.paidUntil}</dd>
                  </>
                )}
              </dl>
            </>
          ) : (
            <>
              <p className="mt-2 text-sm text-foreground-muted">
                {t(
                  "Zagrajmy costs nothing up front. When you sell tickets here, we keep %(percent)s%% of each order. Free events stay free.",
                  { percent },
                )}
              </p>
              <h3 className="mt-5 text-sm font-semibold text-foreground">
                {t("Technical Partner")}
              </h3>
              <p className="mt-1 text-sm text-foreground">
                {t(
                  "We run the technical side of your convention with you and are there on the day. You can negotiate the ticket fee.",
                )}
              </p>
            </>
          )}
          {canManage && (
            <div className="mt-5 flex flex-wrap gap-3">
              <a href={`mailto:${supportEmail}`} className="btn btn-secondary">
                <Icon icon={envelopeOutline} className="w-4 h-4" />
                <span className="btn-label">
                  {plan.hasDeal ? t("Ask about your terms") : t("Talk to us about partnering")}
                </span>
              </a>
              {plan.hasBillingHistory && (
                <form method="post" action="/multiverse/panel/billing/do/portal">
                  <CsrfField />
                  <button type="submit" className="btn btn-secondary px-4 py-2 text-sm">
                    <Icon icon={documentTextOutline} className="w-4 h-4" />
                    <span className="btn-label">{t("Invoices and billing")}</span>
                  </button>
                </form>
              )}
            </div>
          )}
        </section>
      </div>
    </PanelLayout>
  );
}
