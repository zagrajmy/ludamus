import type { ProfileSidebar } from "../../generated/ProfileSidebar";
import type { TicketEvent } from "../../generated/TicketEvent";
import type { ShellProps } from "../../layouts/Shell";

import { TicketCard } from "../../components/TicketCard";
import { translator } from "../../i18n";
import { ProfileLayout } from "../../layouts/Profile";
import { Button } from "../../tessera/Button";

/** Django's `user/user/tickets.html`: the tickets held for this sphere's events, by event. */
export default function Tickets({
  shell,
  sidebar,
  events,
}: {
  shell: ShellProps;
  sidebar: ProfileSidebar;
  events: TicketEvent[];
}) {
  const { t } = translator(shell.locale);
  return (
    <ProfileLayout
      shell={shell}
      sidebar={sidebar}
      title={t("Tickets")}
      closeUrl="/crowd/profile/"
      height="full"
    >
      {events.length > 0 ? (
        <>
          <p className="text-sm text-foreground-muted mb-4">
            {t("Show a code, or its QR, at the entrance. Each one admits one person.")}
          </p>
          <div className="space-y-8">
            {events.map((event) => (
              <section key={event.slug} aria-labelledby={`tickets-${event.slug}`}>
                <h2
                  id={`tickets-${event.slug}`}
                  className="font-semibold text-foreground wrap-anywhere"
                >
                  <a href={`/event/${event.slug}/`} className="hover:underline underline-offset-4">
                    {event.name}
                  </a>
                </h2>
                <p className="text-sm text-foreground-muted mb-3">
                  <time dateTime={event.start}>{event.startLabel}</time>
                </p>
                <ul className="grid gap-3 sm:grid-cols-2">
                  {event.tickets.map((ticket) => (
                    <TicketCard key={ticket.code} {...ticket} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      ) : (
        <>
          <h2 className="font-semibold text-foreground">{t("No tickets yet")}</h2>
          <p className="mt-1 text-sm text-foreground-muted">
            {t(
              "Tickets you buy for events in this sphere show up here, ready to show at the entrance.",
            )}
          </p>
          <div className="mt-4">
            <Button href="/" variant="secondary">
              {t("Browse events")}
            </Button>
          </div>
        </>
      )}
    </ProfileLayout>
  );
}
