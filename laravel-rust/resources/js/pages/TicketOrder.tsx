import { router } from "@inertiajs/react";
import { useEffect } from "react";

import type { OrderPage } from "../generated/OrderPage";

import { Icon } from "../components/Icon";
import { ticketMini, userPlusMini } from "../components/icons";
import { type Translate, translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

function heading(page: OrderPage, { t }: Translate) {
  switch (page.state) {
    case "paid":
      return t("You're going!");
    case "confirming":
    case "confirmation_late":
    case "awaiting_transfer":
      return t("Confirming your payment");
    case "refunded":
      return t("Order refunded");
    default:
      return t("Order not completed");
  }
}

function Explanation({ page, tr }: { page: OrderPage; tr: Translate }) {
  const { t } = tr;
  const line = (text: string) => <p className="text-foreground">{text}</p>;
  switch (page.state) {
    case "paid":
      return (
        <>
          {line(
            page.isGuest
              ? t("Show these codes at the entrance.")
              : t("Show these codes at the entrance. They're also saved under My tickets."),
          )}
          <ul className="grid gap-3 sm:grid-cols-2">
            {page.tickets.map((ticket) => (
              <li key={ticket.code} className="card card-body flex items-center gap-4">
                <img
                  src={ticket.qr}
                  alt={t("QR code for ticket %(code)s", { code: ticket.code })}
                  className="size-24 shrink-0 rounded-lg bg-white p-1.5"
                  width={96}
                  height={96}
                />
                <div className="min-w-0">
                  <div className="text-sm text-foreground-muted wrap-anywhere">
                    {ticket.typeName}
                  </div>
                  <div className="font-mono text-lg font-semibold tracking-widest text-foreground">
                    {ticket.code}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      );
    case "confirming":
      return line(
        t(
          "Stripe is confirming the payment. This page updates on its own; it usually takes a few seconds.",
        ),
      );
    case "awaiting_transfer":
      return line(
        t(
          "Your bank is still processing the transfer. Your tickets are held until it's through; come back to this page to see them.",
        ),
      );
    case "confirmation_late":
      return line(
        t(
          "Stripe hasn't confirmed this payment yet. Reload the page in a few minutes: if you were charged, your tickets appear here.",
        ),
      );
    case "refunded":
      return line(
        t(
          "The organizer refunded this order. The money is on its way back to you; the tickets no longer admit anyone.",
        ),
      );
    default:
      return (
        <>
          {line(t("Nothing was charged and the tickets went back on sale."))}
          <a href={`/event/${page.eventSlug}/tickets/`} className="btn btn-primary">
            <span className="btn-label">{t("Choose tickets again")}</span>
          </a>
        </>
      );
  }
}

function Keep({ page, tr }: { page: OrderPage; tr: Translate }) {
  const { t } = tr;
  if (page.signedIn) {
    return (
      <section className="card" aria-labelledby="keep-tickets-heading">
        <div className="card-body space-y-3">
          <h2 id="keep-tickets-heading" className="font-semibold text-foreground">
            {t("Add these tickets to your account")}
          </h2>
          <p className="text-sm text-foreground-muted">
            {t(
              "They'll wait for you under My tickets, next to your sign-ups, and this link stops working for anyone else. If you bought them with another email address, we'll send a confirmation link there first.",
            )}
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() =>
              router.post(`/event/${page.eventSlug}/tickets/orders/${page.reference}/do/claim`)
            }
          >
            <Icon icon={ticketMini} className="w-5 h-5" />
            <span className="btn-label">{t("Add to my account")}</span>
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="card" aria-labelledby="keep-tickets-heading">
      <div className="card-body space-y-3">
        <h2 id="keep-tickets-heading" className="font-semibold text-foreground">
          {t("Keep your tickets safe")}
        </h2>
        <p className="text-sm text-foreground-muted">
          {t(
            "We've emailed a link to this page to %(email)s. Create a free account, or log in, to keep the tickets with your sign-ups and stop anyone else using the link.",
            { email: page.email },
          )}
        </p>
        <div className="flex flex-wrap gap-3">
          <a href={page.signUpUrl} className="btn btn-primary">
            <Icon icon={userPlusMini} className="w-5 h-5" />
            <span className="btn-label">{t("Create an account")}</span>
          </a>
          <a href={page.signInUrl} className="btn btn-secondary">
            <span className="btn-label">{t("Log in")}</span>
          </a>
        </div>
      </div>
    </section>
  );
}

/** Django's `event/ticket-order.html`: the buyer's order and, once paid, its tickets. */
export default function TicketOrder({ shell, page }: { shell: ShellProps; page: OrderPage }) {
  const tr = translator(shell.locale);
  const { t } = tr;
  // While Stripe confirms a card or BLIK payment, the page re-reads itself every 3 s.
  useEffect(() => {
    if (page.state !== "confirming") return undefined;
    const timer = window.setInterval(() => router.reload({ only: ["page"] }), 3000);
    return () => window.clearInterval(timer);
  }, [page.state]);
  return (
    <Shell shell={shell}>
      <div className="max-w-2xl mx-auto w-full space-y-6" aria-live="polite">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-foreground">{heading(page, tr)}</h1>
          <p className="mt-1 text-foreground-muted">
            <a
              href={`/event/${page.eventSlug}/`}
              className="underline decoration-dotted underline-offset-4 hover:decoration-solid"
            >
              {page.eventName}
            </a>
            {" · "}
            {t("Order #%(pk)s", { pk: page.id })}
          </p>
        </div>
        <Explanation page={page} tr={tr} />
        {page.claimable && <Keep page={page} tr={tr} />}
        <section className="card" aria-labelledby="order-summary-heading">
          <div className="card-body">
            <h2 id="order-summary-heading" className="font-semibold text-foreground mb-3">
              {t("Order summary")}
            </h2>
            <ul className="divide-y divide-border text-sm">
              {page.lines.map((line) => (
                <li key={line.name} className="flex justify-between gap-4 py-2">
                  <span className="text-foreground wrap-anywhere">
                    <span className="tabular-nums">{line.quantity}×</span> {line.name}
                  </span>
                  <span className="tabular-nums whitespace-nowrap text-foreground">
                    {line.subtotal}
                  </span>
                </li>
              ))}
              <li className="flex justify-between gap-4 py-2 font-semibold">
                <span>{t("Total")}</span>
                <span className="tabular-nums whitespace-nowrap">{page.total}</span>
              </li>
            </ul>
          </div>
        </section>
        {page.state === "paid" && !page.isGuest && (
          <a href="/crowd/profile/tickets/" className="btn btn-primary">
            <Icon icon={ticketMini} className="w-5 h-5" />
            <span className="btn-label">{t("Show my tickets")}</span>
          </a>
        )}
      </div>
    </Shell>
  );
}
