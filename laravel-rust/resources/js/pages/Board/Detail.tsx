import { Link, router } from "@inertiajs/react";
import { useState } from "react";

import type { ListingDetail } from "../../generated/ListingDetail";

import { Icon } from "../../components/Icon";
import { arrowLeftMini, clockMini, mapPinMini, userMini } from "../../components/icons";
import { translator } from "../../i18n";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { StatusBadge, seekingLabel } from "./Index";

/** Django's `board/detail.html`, without responses, the party picker and editing. */
export default function Detail({
  shell,
  listing,
  openForDays,
}: {
  shell: ShellProps;
  listing: ListingDetail;
  openForDays: number;
}) {
  const { t } = translator(shell.locale);
  const { card } = listing;
  const [busy, setBusy] = useState(false);
  const act = (verb: string) =>
    router.post(`/board/${card.id}/do/${verb}`, undefined, {
      preserveScroll: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  const button = (verb: string, label: string, primary = false) => (
    <button
      type="button"
      disabled={busy}
      onClick={() => act(verb)}
      className={`btn ${primary ? "btn-primary" : "btn-secondary"} px-4 py-2 text-sm`}
    >
      {label}
    </button>
  );
  return (
    <Shell shell={shell}>
      <article className="max-w-3xl w-full mx-auto">
        <Link
          href="/board/"
          className="inline-flex items-center gap-1 text-sm text-foreground-secondary hover:text-foreground"
        >
          <Icon icon={arrowLeftMini} className="size-4" />
          {t("Board")}
        </Link>
        <p className="mt-4 flex flex-wrap items-center gap-3 text-sm font-medium text-coral-700 dark:text-coral-300">
          {seekingLabel(card, t)}
          <StatusBadge card={card} t={t} />
        </p>
        <h1 className="mt-1 break-words text-2xl sm:text-3xl font-bold text-foreground">
          {card.title}
        </h1>
        <p className="mt-2 break-words text-foreground-secondary">{card.what}</p>
        <dl className="mt-4 grid gap-2 text-sm text-foreground-secondary">
          <div className="flex min-w-0 items-start gap-2">
            <dt>
              <Icon icon={clockMini} className="size-4 mt-0.5" />
              <span className="sr-only">{t("When")}</span>
            </dt>
            <dd className="min-w-0 break-words">{card.when}</dd>
          </div>
          {(card.medium || card.place) && (
            <div className="flex min-w-0 items-start gap-2">
              <dt>
                <Icon icon={mapPinMini} className="size-4 mt-0.5" />
                <span className="sr-only">{t("Where")}</span>
              </dt>
              <dd className="min-w-0 break-words">
                {[card.medium, card.place].filter(Boolean).join(" · ")}
              </dd>
            </div>
          )}
          <div className="flex min-w-0 items-start gap-2">
            <dt>
              <Icon icon={userMini} className="size-4 mt-0.5" />
              <span className="sr-only">{t("Author")}</span>
            </dt>
            <dd className="min-w-0 break-words">{card.authorName}</dd>
          </div>
          {listing.seats !== null && (
            <div className="flex gap-2">
              <dt>{t("Seats")}:</dt>
              <dd>{listing.seats}</dd>
            </div>
          )}
        </dl>
        {listing.description && (
          <div
            className="prose mt-6 max-w-none break-words"
            dangerouslySetInnerHTML={{ __html: listing.description }}
          />
        )}
        {listing.isAuthor && (
          <section
            aria-label={t("Your listing")}
            className="mt-8 flex flex-col gap-3 rounded-lg border border-border bg-bg-secondary p-4"
          >
            {card.status === "draft" && button("publish", t("Publish listing"), true)}
            {card.status === "open" && (
              <>
                <p className="text-sm text-foreground-secondary">
                  {t("Open listings close %(days)s days after publishing; you can reopen yours.", {
                    days: openForDays,
                  })}
                </p>
                <div>{button("close", t("Close listing"))}</div>
              </>
            )}
            {card.status === "closed" && <div>{button("reopen", t("Reopen listing"))}</div>}
          </section>
        )}
      </article>
    </Shell>
  );
}
