import { Link, router } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { ImportIntegration } from "../../generated/ImportIntegration";
import type { ImportLogItem } from "../../generated/ImportLogItem";
import type { ImportLogState } from "../../generated/ImportLogState";
import type { ShellProps } from "../../layouts/Shell";

import { arrowPathOutline } from "../../components/icons";
import { ImportShell } from "../../components/ImportShell";
import { type Translate, translator } from "../../i18n";
import { type Chrome } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { Input } from "../../tessera/Input";

const STATUSES = ["all", "skipped", "success"] as const;

function pillUrl(base: string, status: string, search: string) {
  const query = new URLSearchParams({ status });
  if (search !== "") query.set("search", search);
  return `${base}/log/?${query.toString()}`;
}

function LogTab({
  state,
  base,
  slug,
  translate,
}: {
  state: ImportLogState;
  base: string;
  slug: string;
  translate: Translate;
}) {
  const { t, n } = translate;
  const [busy, setBusy] = useState(false);
  const act = (action: string, entry: ImportLogItem) =>
    router.post(
      `${base}/do/${action}/`,
      { entry_id: String(entry.id) },
      { preserveScroll: true, onStart: () => setBusy(true), onFinish: () => setBusy(false) },
    );
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const typed = String(new FormData(event.currentTarget).get("search") ?? "");
    const query = new URLSearchParams();
    if (state.status !== "all") query.set("status", state.status);
    query.set("search", typed);
    router.get(`${base}/log/?${query.toString()}`);
  };
  if (state.total === 0 && state.search === "") {
    return (
      <div className="card p-8 text-center">
        <p className="text-foreground-muted">{t("No import attempts logged yet.")}</p>
      </div>
    );
  }
  const labels = { all: t("All"), skipped: t("Errors"), success: t("Successes") };
  const focused = (entry: ImportLogItem) =>
    state.focus !== null && Number(state.focus) === entry.id;
  return (
    <>
      <p className="mb-4 text-sm text-foreground-muted">
        {t("%(total)s attempts · %(successes)s successful · %(errors)s errors", {
          total: state.total,
          successes: state.successCount,
          errors: state.errorCount,
        })}
      </p>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <nav className="flex flex-wrap gap-2" aria-label={t("Status filter")}>
          {STATUSES.map((status) => (
            <Button
              key={status}
              href={pillUrl(base, status, state.search)}
              visit
              variant="secondary"
              size="btn-sm"
              aria-current={state.status === status ? "page" : undefined}
              className={state.status === status ? "font-semibold underline" : undefined}
            >
              {labels[status]}
            </Button>
          ))}
        </nav>
        <form method="get" onSubmit={search} className="flex items-center gap-2" role="search">
          <label htmlFor="log-search" className="sr-only">
            {t("Search by title or display name")}
          </label>
          <Input
            type="search"
            id="log-search"
            name="search"
            defaultValue={state.search}
            placeholder={t("Search title or display name")}
            className="w-auto"
          />
          <Button variant="secondary" size="btn-sm">
            {t("Search")}
          </Button>
          {state.search !== "" && (
            <Link
              className="text-sm text-foreground-muted underline"
              href={state.status === "all" ? `${base}/log/` : `${base}/log/?status=${state.status}`}
            >
              {t("Clear")}
            </Link>
          )}
        </form>
      </div>
      {state.showErrors && state.errors.length > 0 && (
        <section className="mb-6" aria-labelledby="import-log-errors">
          <h2 id="import-log-errors" className="mb-3 text-sm font-semibold text-foreground">
            {n("%(count)s error", "%(count)s errors", state.errorCount)}
          </h2>
          <ul className="space-y-3">
            {state.errors.map((entry) => (
              <li
                key={entry.id}
                id={`entry-${entry.id}`}
                className={`card p-4 sm:p-5 ${focused(entry) ? "ring-2 ring-primary" : ""}`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-foreground-muted">
                      {t("Row %(index)s · %(at)s", {
                        index: Number(entry.rowNumber),
                        at: entry.attemptedAt,
                      })}
                    </p>
                    <p className="mt-1 text-sm font-medium text-foreground">{entry.reason}</p>
                    {(entry.title !== "" || entry.displayName !== "") && (
                      <p className="mt-1 text-xs text-foreground-muted">
                        {[entry.title, entry.displayName].filter((part) => part !== "").join(" · ")}
                      </p>
                    )}
                    <details className="mt-2 text-xs">
                      <summary className="cursor-pointer text-foreground-muted">
                        {t("Response")}
                      </summary>
                      <pre className="mt-2 whitespace-pre-wrap break-words rounded bg-bg-tertiary p-2 text-foreground-muted">
                        {entry.responseJson}
                      </pre>
                    </details>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="btn"
                    icon={arrowPathOutline}
                    disabled={busy}
                    onClick={() => act("retry-entry", entry)}
                    className="shrink-0 gap-3"
                  >
                    {t("Retry")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {state.showSuccesses && state.successes.length > 0 && (
        <details id="import-log-successes" className="card p-4 sm:p-5" open={state.successesOpen}>
          <summary className="cursor-pointer text-sm font-semibold text-foreground">
            {n("%(count)s successful import", "%(count)s successful imports", state.successCount)}
          </summary>
          <ul className="mt-3 space-y-2">
            {state.successes.map((entry) => (
              <li
                key={entry.id}
                id={`entry-${entry.id}`}
                className={`border-t border-border pt-2 ${focused(entry) ? "ring-2 ring-primary rounded" : ""}`}
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground">
                      {entry.title === "" ? entry.displayName : entry.title}
                    </p>
                    <p className="text-xs text-foreground-muted">
                      {entry.displayName !== "" && entry.title !== ""
                        ? `${entry.displayName} · ${entry.attemptedAt}`
                        : entry.attemptedAt}
                    </p>
                  </div>
                  {entry.sessionId !== null && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        href={`/panel/event/${slug}/proposals/${entry.sessionId}/`}
                        visit
                        variant="secondary"
                        size="btn"
                      >
                        {t("View proposal")}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="btn"
                        icon={arrowPathOutline}
                        disabled={busy}
                        onClick={() => act("reimport-entry", entry)}
                        className="gap-3"
                      >
                        {t("Reimport")}
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
      {state.errors.length === 0 && state.successes.length === 0 && (
        <p className="text-sm text-foreground-muted">{t("No entries match the current filter.")}</p>
      )}
    </>
  );
}

/** Django's `panel/import-log.html`: every attempt, errors first, with retry and reimport. */
export default function ImportLog({
  shell,
  chrome,
  integration,
  state,
}: {
  shell: ShellProps;
  chrome: Chrome;
  integration: ImportIntegration | null;
  state: ImportLogState | null;
}) {
  const translate = translator(shell.locale);
  return (
    <ImportShell shell={shell} chrome={chrome} integration={integration} tab="log">
      {(_, base) =>
        state === null ? null : (
          <LogTab state={state} base={base} slug={chrome.event.slug} translate={translate} />
        )
      }
    </ImportShell>
  );
}
