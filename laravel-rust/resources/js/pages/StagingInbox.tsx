import { router } from "@inertiajs/react";
import { useEffect, useRef, useState } from "react";

import type { CapturedEmail } from "../generated/CapturedEmail";
import type { Inbox } from "../generated/Inbox";

import { Icon } from "../components/Icon";
import {
  arrowTopRightOnSquareOutline,
  clipboardOutline,
  inboxOutline,
  magnifyingGlassOutline,
} from "../components/icons";
import { translator } from "../i18n";
import { Shell, type ShellProps } from "../layouts/Shell";
import { Button } from "../tessera/Button";
import { Copy } from "../tessera/Copy";
import { Input } from "../tessera/Input";
import { useHydrated } from "../use-hydrated";

const POLL_MS = 3000;
const BASE = "/dev/emails/";

function href(query: string, id: string | null) {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (id) params.set("m", id);
  const search = params.toString();
  return search ? `${BASE}?${search}` : BASE;
}

/** Django's `staging_email_inbox.html`: the list, the open email, and live updates while the
 * tab is visible (`staging-inbox.ts`), announcing what arrived. */
export default function StagingInbox({ shell, inbox }: { shell: ShellProps; inbox: Inbox }) {
  const { t, n } = translator(shell.locale);
  const live = useHydrated();
  const [announcement, setAnnouncement] = useState("");
  const seen = useRef<Set<string>>(
    new Set(inbox.days.flatMap((day) => day.emails.map((e) => e.id))),
  );

  useEffect(() => {
    const timer = globalThis.setInterval(() => {
      if (!document.hidden) router.reload({ only: ["inbox"] });
    }, POLL_MS);
    return () => globalThis.clearInterval(timer);
  }, []);

  useEffect(() => {
    const ids = inbox.days.flatMap((day) => day.emails.map((email) => email.id));
    const fresh = ids.filter((id) => !seen.current.has(id)).length;
    seen.current = new Set(ids);
    if (fresh > 0)
      setAnnouncement(fresh === 1 ? t("A new email arrived.") : t("New emails arrived."));
  }, [inbox, t]);

  const { selected, requested, query } = inbox;
  const hiddenOnPhone = requested ? "max-lg:hidden" : "";
  return (
    <Shell shell={shell}>
      <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold text-foreground">
            {t("Captured emails")}
          </h1>
          <p className={`mt-1 text-sm text-foreground-muted text-pretty ${hiddenOnPhone}`}>
            {inbox.total > 0 && (
              <>
                <span className="tabular-nums">
                  {n("%(counter)s email", "%(counter)s emails", inbox.total, {
                    counter: inbox.total,
                  })}
                </span>{" "}
                ·{" "}
              </>
            )}
            {t("none of it reaches a real inbox")}
            <span data-inbox-live="" hidden={!live}>
              {" "}
              ·{" "}
              <span
                className="mx-0.5 inline-block size-1.5 rounded-full bg-success align-middle"
                aria-hidden="true"
              />
              {t("Live")}
            </span>
          </p>
        </div>
        {inbox.total > 0 && (
          <form method="get" role="search" className={`flex w-full gap-2 sm:w-80 ${hiddenOnPhone}`}>
            <label htmlFor="inbox-search" className="sr-only">
              {t("Search emails")}
            </label>
            <Input
              id="inbox-search"
              name="q"
              type="search"
              defaultValue={query}
              spellCheck={false}
              placeholder={t("Address, subject or text")}
            />
            <Button
              variant="secondary"
              icon={magnifyingGlassOutline}
              fullWidthMobile={false}
              className="shrink-0"
            >
              {t("Search")}
            </Button>
          </form>
        )}
      </div>
      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
      {inbox.total === 0 ? (
        <section className="card mx-auto w-full max-w-xl px-6 py-14 text-center">
          <Icon icon={inboxOutline} className="mx-auto size-7 text-foreground-muted" />
          <h2 className="mt-3 font-semibold text-foreground">{t("Nothing sent yet")}</h2>
          <p className="mx-auto mt-1.5 max-w-sm text-sm text-foreground-secondary text-pretty">
            {t(
              "Trigger an email in another tab (change an address, join a waiting list) and it will appear here within seconds.",
            )}
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(20rem,24rem)_minmax(0,1fr)]">
          <nav aria-label={t("Emails")} className={`card overflow-hidden ${hiddenOnPhone}`}>
            {query && (
              <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-border px-4 py-2.5 text-sm text-foreground-secondary">
                <span>
                  {n(
                    "%(counter)s match for “%(query)s”",
                    "%(counter)s matches for “%(query)s”",
                    inbox.matchCount,
                    { counter: inbox.matchCount, query },
                  )}
                </span>
                <a href={BASE} className="text-primary hover:underline">
                  {t("Clear search")}
                </a>
              </p>
            )}
            <div>
              {inbox.days.length > 0 ? (
                inbox.days.map((day, index) => (
                  <section key={day.label} aria-labelledby={`inbox-day-${index}`}>
                    <h2
                      id={`inbox-day-${index}`}
                      className="px-4 pt-4 pb-1.5 text-xs font-medium text-foreground-muted first-letter:uppercase"
                    >
                      {day.label}
                    </h2>
                    <ul className="divide-y divide-border">
                      {day.emails.map((email) => (
                        <ListItem
                          key={email.id}
                          email={email}
                          query={query}
                          current={email.id === selected?.id}
                          t={t}
                        />
                      ))}
                    </ul>
                  </section>
                ))
              ) : (
                <div className="px-6 py-10 text-center">
                  <p className="text-sm font-medium text-foreground">{t("No email matches")}</p>
                  <p className="mt-1 text-sm text-foreground-secondary">
                    {t("Search looks through recipients, senders, subjects and message text.")}
                  </p>
                </div>
              )}
              {inbox.truncated && (
                <p className="border-t border-border px-4 py-3 text-xs text-foreground-muted text-pretty">
                  {t("Showing the newest %(shown)s. Search to reach older emails.", {
                    shown: 100,
                  })}
                </p>
              )}
            </div>
          </nav>
          <div className={`lg:sticky lg:top-20 ${requested ? "" : "max-lg:hidden"}`}>
            {selected ? (
              <Reader email={selected} query={query} t={t} />
            ) : (
              requested && (
                <div className="card px-6 py-12 text-center">
                  <h2 className="mt-3 font-semibold text-foreground">{t("This email is gone")}</h2>
                  <p className="mx-auto mt-1 max-w-sm text-sm text-foreground-secondary text-pretty">
                    {t("Its capture file was cleared. The emails still here are in the list.")}
                  </p>
                </div>
              )
            )}
          </div>
        </div>
      )}
    </Shell>
  );
}

type T = ReturnType<typeof translator>["t"];

function ListItem({
  email,
  query,
  current,
  t,
}: {
  email: CapturedEmail;
  query: string;
  current: boolean;
  t: T;
}) {
  return (
    <li>
      <a
        href={href(query, email.id)}
        onClick={(event) => {
          event.preventDefault();
          router.visit(href(query, email.id), { preserveScroll: true });
        }}
        aria-current={current ? "true" : undefined}
        className="group relative block px-4 py-3 hover:bg-bg-tertiary/60 aria-[current=true]:bg-bg-tertiary"
      >
        <span className="flex items-baseline gap-2">
          <span className="truncate text-sm text-foreground-secondary">{email.to || "—"}</span>
          {email.sentAt && (
            <time
              dateTime={email.sentAt}
              className="ms-auto shrink-0 text-xs tabular-nums text-foreground-muted"
            >
              {email.sentTime}
            </time>
          )}
        </span>
        <span className="mt-0.5 block truncate text-sm font-medium text-foreground">
          {email.subject || t("(no subject)")}
        </span>
        {email.preview && (
          <span className="mt-0.5 block truncate text-sm text-foreground-muted">
            {email.preview}
          </span>
        )}
      </a>
    </li>
  );
}

function Reader({ email, query, t }: { email: CapturedEmail; query: string; t: T }) {
  return (
    <article aria-labelledby="inbox-subject" className="card overflow-hidden">
      <header className="px-5 pt-5 pb-4 sm:px-7 sm:pt-6">
        <h2
          id="inbox-subject"
          className="text-lg sm:text-xl font-semibold text-foreground text-balance [overflow-wrap:anywhere]"
        >
          {email.subject || t("(no subject)")}
        </h2>
        <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5 text-sm">
          <dt className="text-foreground-muted">{t("To")}</dt>
          <dd className="flex min-w-0 flex-wrap items-baseline gap-x-3">
            <span className="font-medium text-foreground [overflow-wrap:anywhere]">
              {email.to || "—"}
            </span>
            {email.to && query !== email.to && (
              <a href={href(email.to, email.id)} className="text-sm text-primary hover:underline">
                {t("Only this address")}
              </a>
            )}
          </dd>
          <dt className="text-foreground-muted">{t("From")}</dt>
          <dd className="text-foreground-secondary [overflow-wrap:anywhere]">
            {email.sender || "—"}
          </dd>
          <dt className="text-foreground-muted">{t("Sent")}</dt>
          <dd className="text-foreground-secondary tabular-nums">{email.sentLong || "—"}</dd>
        </dl>
        {email.links.length > 0 && (
          <ul className="mt-5 space-y-2" aria-label={t("Links")}>
            {email.links.map((link, index) => (
              <li key={link} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
                <Button
                  href={link}
                  target="_blank"
                  rel="noopener"
                  variant={index === 0 ? "primary" : "secondary"}
                  icon={arrowTopRightOnSquareOutline}
                  className="shrink-0"
                >
                  {t("Open link")}
                </Button>
                <code
                  className="min-w-0 flex-1 truncate text-xs text-foreground-muted max-sm:order-last max-sm:basis-full"
                  title={link}
                >
                  {link.replace(/^https?:\/\//u, "")}
                </code>
                <Copy
                  text={link}
                  variant="icon"
                  glyph={clipboardOutline}
                  iconClassName="size-4"
                  label={t("Copy link")}
                  className="shrink-0 max-sm:ms-auto"
                />
              </li>
            ))}
          </ul>
        )}
      </header>
      <div className="border-t border-border px-5 py-5 sm:px-7 sm:py-6">
        {email.body ? (
          <div className="max-w-prose whitespace-pre-wrap text-[0.9375rem] leading-relaxed text-foreground [overflow-wrap:anywhere]">
            {email.body}
          </div>
        ) : (
          <p className="text-sm italic text-foreground-muted">{t("This email has no text.")}</p>
        )}
      </div>
      <details className="group border-t border-border">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-3 text-sm font-medium text-foreground-secondary hover:text-foreground sm:px-7">
          {t("Message source")}
        </summary>
        <pre className="max-h-96 overflow-auto border-t border-border px-5 py-4 text-xs leading-relaxed text-foreground-secondary sm:px-7">
          {email.source}
        </pre>
      </details>
    </article>
  );
}
