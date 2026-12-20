import type { ListingCard } from "../../generated/ListingCard";

import { megaphoneOutline, plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { Button } from "../../tessera/Button";
import { EmptyState } from "../../tessera/EmptyState";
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
            <Button href="/board/" visit variant="secondary">
              {t("Board")}
            </Button>
            <Button href="/board/create/" visit icon={plusOutline}>
              {t("Add listing")}
            </Button>
          </div>
        </div>
        {listings.length > 0 ? (
          <ul className="rounded-lg border border-border bg-bg-secondary divide-y divide-border overflow-hidden">
            {listings.map((card) => (
              <Card key={card.id} card={card} t={t} showStatus />
            ))}
          </ul>
        ) : (
          <EmptyState
            icon={megaphoneOutline}
            title={t("You have no listings yet")}
            text={t("Add one, and people looking for the same thing will find you on the board.")}
          />
        )}
      </div>
    </Shell>
  );
}
