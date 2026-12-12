import type { ShopOffer } from "../generated/ShopOffer";
import type { ShopPage } from "../generated/ShopPage";

import { CsrfField } from "../components/CsrfField";
import { Icon } from "../components/Icon";
import { checkCircleMini, lockClosedMini } from "../components/icons";
import { type Translate, translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";

function Availability({ offer, tr }: { offer: ShopOffer; tr: Translate }) {
  if (offer.state === "sold_out") {
    return <span className="text-danger-text">{tr.t("Sold out")}</span>;
  }
  if (offer.state === "not_yet") {
    return (
      <span className="text-foreground-muted">
        {tr.t("On sale from %(when)s", { when: offer.opens ?? "" })}
      </span>
    );
  }
  if (offer.state === "ended") {
    return <span className="text-foreground-muted">{tr.t("Sales closed")}</span>;
  }
  if (offer.fewLeft && offer.remaining !== null) {
    return (
      <span className="text-warning-text">
        {tr.n("%(counter)s left", "%(counter)s left", offer.remaining, {
          counter: offer.remaining,
        })}
      </span>
    );
  }
  return null;
}

/** Django's sentence wraps its link in markup inside the msgid; the link is drawn here. */
function guestNote(tr: Translate, loginUrl: string) {
  const sentence = tr.t(
    'No account needed. <a href="%(login_url)s?next=%(next)s" class="underline underline-offset-4">Log in</a> first to save the tickets to yours.',
  );
  const parts = /^(.*)<a [^>]*>(.*)<\/a>(.*)$/s.exec(sentence);
  if (parts === null) return sentence;
  return (
    <>
      {parts[1]}
      <a href={loginUrl} className="underline underline-offset-4">
        {parts[2]}
      </a>
      {parts[3]}
    </>
  );
}

/** Django's `event/tickets.html`: what the event sells and the way to Checkout. */
export default function Tickets({ shell, page }: { shell: ShellProps; page: ShopPage }) {
  const tr = translator(shell.locale);
  const { t, n } = tr;
  const buyable = (offer: ShopOffer) => offer.state === "on_sale" && page.acceptingPayments;
  return (
    <Shell shell={shell}>
      <header className="mb-6">
        <h1 className="text-2xl sm:text-3xl font-bold text-foreground mb-2 wrap-anywhere">
          {t("Tickets")}
        </h1>
        <p className="text-foreground-muted">
          <a
            href={`/event/${page.eventSlug}/`}
            className="underline decoration-dotted underline-offset-4 hover:decoration-solid"
          >
            {page.eventName}
          </a>
          {" · "}
          <time dateTime={page.startIso}>{page.startLabel}</time>
        </p>
      </header>
      <div className="max-w-2xl mx-auto w-full space-y-6">
        {page.viewerTickets > 0 && (
          <p className="flex items-center gap-2 text-sm text-foreground">
            <Icon icon={checkCircleMini} className="size-5 shrink-0 text-success-text" />
            <span>
              {n(
                "You have %(counter)s ticket for this event.",
                "You have %(counter)s tickets for this event.",
                page.viewerTickets,
                { counter: page.viewerTickets },
              )}{" "}
              <a
                href="/crowd/profile/tickets/"
                className="font-medium underline underline-offset-4"
              >
                {t("Show my tickets")}
              </a>
            </span>
          </p>
        )}
        <form
          method="post"
          action={`/event/${page.eventSlug}/tickets/do/buy`}
          className="space-y-6"
        >
          <CsrfField />
          <ul className="card divide-y divide-border">
            {page.offers.map((offer) => (
              <li
                key={offer.id}
                className="card-body flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <h2 className="font-semibold text-foreground wrap-anywhere">
                    <label htmlFor={buyable(offer) ? `quantity-${offer.id}` : undefined}>
                      {offer.name}
                    </label>
                  </h2>
                  {offer.description !== "" && (
                    <p className="mt-0.5 text-sm text-foreground-muted whitespace-pre-line">
                      {offer.description}
                    </p>
                  )}
                  <p className="mt-1 text-sm">
                    <span className="font-medium tabular-nums text-foreground">{offer.price}</span>
                    {(offer.state !== "on_sale" || offer.fewLeft) && " · "}
                    <Availability offer={offer} tr={tr} />
                  </p>
                </div>
                {buyable(offer) && (
                  <input
                    type="number"
                    id={`quantity-${offer.id}`}
                    name={`quantity-${offer.id}`}
                    defaultValue="0"
                    min="0"
                    max={offer.maxQuantity}
                    inputMode="numeric"
                    aria-label={t("How many: %(name)s", { name: offer.name })}
                    className="w-24 border border-border rounded-lg px-3 py-2 bg-bg-primary text-center tabular-nums focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                )}
              </li>
            ))}
          </ul>
          {page.onSale ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <button type="submit" className="btn btn-primary btn-lg">
                <Icon icon={lockClosedMini} className="w-5 h-5" />
                <span className="btn-label">{t("Continue to payment")}</span>
              </button>
              <p className="text-sm text-foreground-muted">
                {t(
                  "Payment by card, BLIK or bank transfer on Stripe's secure page. Up to %(limit)s tickets per order.",
                  { limit: page.maxPerOrder },
                )}
                {!page.signedIn && <> {guestNote(tr, page.loginUrl)}</>}
              </p>
            </div>
          ) : (
            !page.acceptingPayments && (
              <p className="text-sm text-foreground-muted">
                {t("Ticket sales for this event haven't opened yet. Check back soon.")}
              </p>
            )
          )}
        </form>
      </div>
    </Shell>
  );
}
