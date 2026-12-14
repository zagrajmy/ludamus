import { router } from "@inertiajs/react";
import { useState } from "react";

import type { ArchivedType } from "../../generated/ArchivedType";
import type { LedgerStatus } from "../../generated/LedgerStatus";
import type { OrderRow } from "../../generated/OrderRow";
import type { PayoutStatus } from "../../generated/PayoutStatus";
import type { SalesSummary } from "../../generated/SalesSummary";
import type { TicketTypeRow } from "../../generated/TicketTypeRow";
import type { ShellProps } from "../../layouts/Shell";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import { plusOutline } from "../../components/icons";
import { type Translate, translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

const th = "px-4 py-3 text-sm font-medium text-foreground-secondary";
const cell = "px-4 py-4 text-sm";
const small = "btn btn-secondary px-3 py-1.5 text-xs gap-1.5 rounded-xl";

function Stat({ value, label }: { value: string | number; label: string }) {
  return (
    <div className="card">
      <div className="card-body">
        <div className="text-2xl font-semibold tabular-nums text-foreground">{value}</div>
        <div className="mt-1 text-sm text-foreground-muted">{label}</div>
      </div>
    </div>
  );
}

function StatusBadge({ status, tr }: { status: LedgerStatus; tr: Translate }) {
  const badge = "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium";
  if (status === "paid") {
    return (
      <span className={`${badge} bg-success-bg text-success-text`}>
        {tr.tc("ticket order", "Paid")}
      </span>
    );
  }
  if (status === "awaiting_payment") {
    return (
      <span className={`${badge} bg-warning-bg text-warning-text`}>{tr.t("Awaiting payment")}</span>
    );
  }
  return (
    <span className={`${badge} bg-bg-tertiary text-foreground-muted`}>{tr.t("Refunded")}</span>
  );
}

function AddLink({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} className="btn btn-primary">
      <Icon icon={plusOutline} className="w-4 h-4" />
      <span className="btn-label">{label}</span>
    </a>
  );
}

/** Django's `panel/tickets.html`: payouts, takings, ticket types and the newest orders. */
export default function Tickets({
  shell,
  chrome,
  payout,
  canManage,
  feePercent,
  summary,
  rows,
  archived,
  orders,
  moreOrders,
  next,
}: {
  shell: ShellProps;
  chrome: Chrome;
  payout: PayoutStatus;
  canManage: boolean;
  feePercent: string;
  summary: SalesSummary;
  rows: TicketTypeRow[];
  archived: ArchivedType[];
  orders: OrderRow[];
  moreOrders: boolean;
  next: string;
}) {
  const tr = translator(shell.locale);
  const { t, n } = tr;
  const base = `/panel/event/${chrome.event.slug}/tickets`;
  const [refunding, setRefunding] = useState<OrderRow | null>(null);
  const incomplete = payout === "incomplete";
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="tickets"
      title={t("Tickets")}
      subtitle={chrome.event.name}
      actions={rows.length > 0 && <AddLink href={`${base}/create/`} label={t("Add ticket type")} />}
    >
      <div className="panel-bleed max-w-5xl space-y-8">
        {payout !== "active" && (
          <section className="card" aria-labelledby="payouts-heading">
            <div className="card-body max-w-2xl">
              <h2 id="payouts-heading" className="text-lg font-semibold text-foreground">
                {incomplete ? t("Finish setting up payouts") : t("Connect Stripe to sell tickets")}
              </h2>
              <p className="mt-2 text-sm text-foreground-muted">
                {incomplete
                  ? t(
                      "Stripe still needs a few details before it can take payments for you. Ticket types stay off sale until then.",
                    )
                  : t(
                      "Ticket money goes straight to your sphere's own Stripe account. Until it is connected, ticket types stay off sale.",
                    )}
              </p>
              {canManage && (
                <form method="post" action="/multiverse/panel/billing/do/connect" className="mt-5">
                  <CsrfField />
                  <input type="hidden" name="next" value={next} />
                  <button type="submit" className="btn btn-secondary">
                    <span className="btn-label">
                      {incomplete ? t("Continue Stripe setup") : t("Connect Stripe")}
                    </span>
                  </button>
                </form>
              )}
            </div>
          </section>
        )}
        {(rows.length > 0 || archived.length > 0) && (
          <section aria-labelledby="sales-heading" className="space-y-3">
            <h2 id="sales-heading" className="text-lg font-semibold text-foreground">
              {t("Sales so far")}
            </h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat value={summary.tickets} label={t("tickets sold")} />
              <Stat value={summary.gross} label={t("paid by buyers")} />
              <Stat
                value={summary.fees}
                label={t("Zagrajmy %(percent)s%% and Stripe fees (est.)", { percent: feePercent })}
              />
              <Stat value={summary.net} label={t("you keep (est.)")} />
            </div>
            <p className="text-xs text-foreground-muted max-w-2xl">
              {t(
                "Stripe's fee depends on the card and payment method; the exact amount for every payment is in your Stripe dashboard.",
              )}
            </p>
          </section>
        )}
        <section aria-labelledby="types-heading" className="space-y-3">
          <h2 id="types-heading" className="text-lg font-semibold text-foreground">
            {t("Ticket types")}
          </h2>
          {rows.length > 0 ? (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="min-w-full divide-y divide-border">
                <thead className="bg-bg-secondary">
                  <tr>
                    <th scope="col" className={`${th} text-left`}>
                      {t("Ticket")}
                    </th>
                    <th scope="col" className={`${th} text-right`}>
                      {t("Price")}
                    </th>
                    <th scope="col" className={`${th} text-right`}>
                      {t("You keep (est.)")}
                    </th>
                    <th scope="col" className={`${th} text-right`}>
                      {t("Sold")}
                    </th>
                    <th scope="col" className={`${th} text-left`}>
                      {t("On sale")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      <span className="sr-only">{t("Actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-bg-primary">
                  {rows.map((row) => (
                    <tr key={row.id} className="hover:bg-bg-tertiary">
                      <td className={`${cell} text-foreground`}>
                        <div className="font-medium wrap-anywhere">{row.name}</div>
                        {row.description !== "" && (
                          <div className="mt-0.5 text-foreground-muted line-clamp-2">
                            {row.description}
                          </div>
                        )}
                      </td>
                      <td className={`${cell} text-right tabular-nums whitespace-nowrap`}>
                        {row.price}
                      </td>
                      <td
                        className={`${cell} text-right tabular-nums whitespace-nowrap text-foreground-muted`}
                      >
                        {row.net}
                      </td>
                      <td className={`${cell} text-right tabular-nums whitespace-nowrap`}>
                        {row.sold}
                        {row.quantity !== null && ` / ${row.quantity}`}
                        {row.held > 0 && (
                          <div className="text-xs text-foreground-muted">
                            {n("%(counter)s in checkout", "%(counter)s in checkout", row.held, {
                              counter: row.held,
                            })}
                          </div>
                        )}
                      </td>
                      <td className={`${cell} text-foreground-muted`}>
                        {row.opens !== null && (
                          <>
                            {row.opens}
                            <br />
                          </>
                        )}
                        {row.closes}
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                          <a href={`${base}/${row.id}/edit/`} className={small} data-row-action>
                            <span className="btn-label">{t("Edit")}</span>
                          </a>
                          <form method="post" action={`${base}/${row.id}/do/archive`}>
                            <CsrfField />
                            <button
                              type="submit"
                              className={small}
                              onClick={(event) => {
                                event.preventDefault();
                                router.post(`${base}/${row.id}/do/archive`);
                              }}
                            >
                              <span className="btn-label">{t("Take off sale")}</span>
                            </button>
                          </form>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="card">
              <div className="card-body max-w-2xl">
                <h3 className="text-lg font-semibold text-foreground">
                  {archived.length > 0
                    ? t("Nothing is on sale now")
                    : t("This event is free to attend")}
                </h3>
                <p className="mt-2 text-sm text-foreground-muted">
                  {t(
                    "Add a ticket type to sell entry on Zagrajmy. Buyers pay by card, BLIK or bank transfer through Stripe; Zagrajmy keeps %(percent)s%% of each order and Stripe charges its own processing fee.",
                    { percent: feePercent },
                  )}
                </p>
                <div className="mt-5">
                  <AddLink href={`${base}/create/`} label={t("Add ticket type")} />
                </div>
              </div>
            </div>
          )}
          {archived.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-foreground-muted">
                {n(
                  "%(counter)s ticket type off sale",
                  "%(counter)s ticket types off sale",
                  archived.length,
                  { counter: archived.length },
                )}
              </summary>
              <ul className="mt-2 divide-y divide-border">
                {archived.map((type) => (
                  <li key={type.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="text-foreground wrap-anywhere">
                      {type.name} · <span className="tabular-nums">{type.price}</span>
                      <span className="text-foreground-muted">
                        {" · "}
                        {n("%(counter)s sold", "%(counter)s sold", type.sold, {
                          counter: type.sold,
                        })}
                      </span>
                    </span>
                    <button
                      type="button"
                      className={small}
                      onClick={() => router.post(`${base}/${type.id}/do/restore`)}
                    >
                      <span className="btn-label">{t("Put back on sale")}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
        {orders.length > 0 && (
          <section aria-labelledby="orders-heading" className="space-y-3">
            <h2 id="orders-heading" className="text-lg font-semibold text-foreground">
              {t("Orders")}
            </h2>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="min-w-full divide-y divide-border">
                <thead className="bg-bg-secondary">
                  <tr>
                    <th scope="col" className={`${th} text-left`}>
                      {t("Buyer")}
                    </th>
                    <th scope="col" className={`${th} text-left`}>
                      {t("Tickets")}
                    </th>
                    <th scope="col" className={`${th} text-right`}>
                      {t("Total")}
                    </th>
                    <th scope="col" className={`${th} text-left`}>
                      {t("Status")}
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      <span className="sr-only">{t("Actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-bg-primary">
                  {orders.map((order) => (
                    <tr key={order.id}>
                      <td className={`${cell} text-foreground`} data-ph-mask>
                        <div className="font-medium wrap-anywhere">
                          {order.buyerName === "" ? order.email : order.buyerName}
                        </div>
                        {order.buyerName !== "" && (
                          <div className="text-foreground-muted wrap-anywhere">{order.email}</div>
                        )}
                        <div className="text-xs text-foreground-muted">
                          #{order.id} · <time dateTime={order.createdIso}>{order.created}</time>
                        </div>
                      </td>
                      <td className={`${cell} text-foreground`}>
                        <ul>
                          {order.lines.map((line) => (
                            <li key={line.name}>
                              <span className="tabular-nums">{line.quantity}×</span> {line.name}
                            </li>
                          ))}
                        </ul>
                      </td>
                      <td className={`${cell} text-right tabular-nums whitespace-nowrap`}>
                        {order.total}
                      </td>
                      <td className={cell}>
                        <StatusBadge status={order.status} tr={tr} />
                      </td>
                      <td className="px-4 py-4">
                        {order.status === "paid" && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              className="btn btn-danger px-3 py-1.5 text-xs gap-1.5 rounded-xl"
                              onClick={() => setRefunding(order)}
                            >
                              <span className="btn-label">{t("Refund order")}</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {moreOrders && (
              <p className="text-sm text-foreground-muted">
                {t(
                  "These are the latest %(shown)s orders. Your Stripe dashboard has all of them, with search.",
                  { shown: orders.length },
                )}
              </p>
            )}
          </section>
        )}
      </div>
      <ConfirmDialog
        open={refunding !== null}
        message={t(
          "Refund %(total)s to the buyer? Their tickets stop being valid. Stripe keeps its processing fee.",
          { total: refunding?.total ?? "" },
        )}
        labels={{ title: t("Please confirm"), cancel: t("Cancel"), confirm: t("Refund order") }}
        onClose={() => setRefunding(null)}
        onConfirm={() => {
          if (refunding !== null) router.post(`${base}/orders/${refunding.id}/do/refund`);
        }}
      />
    </PanelLayout>
  );
}
