import { Link } from "@inertiajs/react";

import type { ListingCard } from "../../generated/ListingCard";

import { Icon } from "../../components/Icon";
import { megaphoneOutline, plusMini } from "../../components/icons";
import { translator } from "../../i18n";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { Card } from "./Index";

/** Django's `board/mine.html`: the author's own listings, drafts and closed ones included. */
export default function Mine({ shell, listings }: { shell: ShellProps; listings: ListingCard[] }) {
  const { t } = translator(shell.locale);
  return (
    <Shell shell={shell} header={null}>
      <div className="max-w-3xl w-full mx-auto">
        <div className="flex flex-wrap items-end justify-between gap-3 mb-6">
          <h1 className="text-2xl sm:text-3xl font-bold text-foreground">{t("My listings")}</h1>
          <div className="flex flex-wrap gap-2">
            <Link href="/board/" className="btn btn-secondary px-4 py-2 text-sm">
              {t("Board")}
            </Link>
            <Link href="/board/create/" className="btn btn-primary px-4 py-2 text-sm">
              <Icon icon={plusMini} className="size-4" />
              {t("Add listing")}
            </Link>
          </div>
        </div>
        {listings.length > 0 ? (
          <ul className="rounded-lg border border-border bg-bg-secondary divide-y divide-border overflow-hidden">
            {listings.map((card) => (
              <Card key={card.id} card={card} t={t} showStatus />
            ))}
          </ul>
        ) : (
          <div className="flex flex-col items-center gap-3 rounded-2xl bg-bg-secondary p-8 text-center">
            <Icon icon={megaphoneOutline} className="size-10 text-foreground-muted" />
            <p className="font-semibold text-foreground">{t("You have no listings yet")}</p>
            <p className="text-foreground-secondary">
              {t("Add one, and people looking for the same thing will find you on the board.")}
            </p>
          </div>
        )}
      </div>
    </Shell>
  );
}
