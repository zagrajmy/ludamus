import { router } from "@inertiajs/react";
import { useState } from "react";

import type { Erratum } from "../../generated/Erratum";
import type { Pages } from "../../generated/Pages";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import { megaphoneOutline, starOutline, starSolid } from "../../components/icons";
import { InfoPopover } from "../../components/InfoPopover";
import { Pagination } from "../../components/Pagination";
import { type Translate, translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

const th = "px-6 py-3 text-left text-xs font-medium text-foreground-muted uppercase tracking-wider";
const TITLE = "<strong>%(title)s</strong>";

/** Django's blocktranslate of one change: the session's title in bold where the catalog puts it. */
function Change({ erratum, translate: { t } }: { erratum: Erratum; translate: Translate }) {
  const noSpace = t("No space");
  const vars = {
    title: "%(title)s",
    space: erratum.newSpaceName ?? noSpace,
    when: erratum.newStart,
    old_space: erratum.oldSpaceName ?? noSpace,
    old_when: erratum.oldStart,
  };
  const sentence =
    erratum.kind === "added"
      ? t("<strong>%(title)s</strong> was added to the agenda: %(space)s, %(when)s", vars)
      : erratum.kind === "moved"
        ? t(
            "<strong>%(title)s</strong> was moved from %(old_space)s, %(old_when)s to %(space)s, %(when)s",
            vars,
          )
        : t("<strong>%(title)s</strong> was removed from the agenda: it was %(space)s, %(when)s", {
            ...vars,
            space: erratum.oldSpaceName ?? noSpace,
            when: erratum.oldStart,
          });
  const [before, after = ""] = sentence.split(TITLE);
  return (
    <>
      {before}
      <strong>{erratum.sessionTitle}</strong>
      {after}
    </>
  );
}

/** Django's `panel/errata.html`: the agenda's changes since it went public, to announce and tick off. */
export default function Errata({
  shell,
  chrome,
  errata,
  pendingCount,
  published,
  pages,
  fullPath,
}: {
  shell: ShellProps;
  chrome: Chrome;
  errata: Erratum[];
  pendingCount: number;
  published: boolean;
  pages: Pages;
  fullPath: string;
}) {
  const translate = translator(shell.locale);
  const { t, n } = translate;
  const base = `/panel/event/${chrome.event.slug}`;
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const post = (action: "acknowledge" | "important", logPk: string, data: Record<string, string>) =>
    router.post(
      `${base}/errata/do/${action}`,
      { ...data, log_pk: logPk, next: fullPath },
      {
        preserveScroll: true,
        onStart: () => setBusy(true),
        onFinish: () => setBusy(false),
        onSuccess: () => setSelected([]),
      },
    );
  const toggle = (logPks: string, on: boolean) =>
    setSelected((current) =>
      on ? [...current, logPks] : current.filter((other) => other !== logPks),
    );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="errata"
      title={t("Errata")}
      subtitle={`${chrome.event.name} · ${n("%(counter)s change to announce", "%(counter)s changes to announce", pendingCount, { counter: pendingCount })}`}
      titleAdornment={
        <InfoPopover
          title={t("What are errata?")}
          body={t(
            "Everything the agenda gained, lost or moved after it went public. Announce a change, then tick it off — what stays unticked is what the audience has not been told yet.",
          )}
        />
      }
    >
      <div className="panel-bleed">
        {errata.length > 0 ? (
          <div>
            <div className="max-sm:px-3 flex flex-wrap items-center gap-2 mb-3">
              <span className="text-sm text-foreground-muted mr-1">
                {t("Selected:")} <span>{selected.length}</span>
              </span>
              <button
                type="button"
                className="btn btn-primary text-sm"
                disabled={selected.length === 0 || busy}
                onClick={() => post("acknowledge", selected.join(","), { acknowledged: "1" })}
              >
                {t("Mark as announced")}
              </button>
              <button
                type="button"
                className="btn btn-secondary text-sm"
                disabled={selected.length === 0 || busy}
                onClick={() => post("acknowledge", selected.join(","), { acknowledged: "0" })}
              >
                {t("Mark as not announced")}
              </button>
            </div>
            <div className="card overflow-x-auto">
              <table className="min-w-full divide-y divide-border">
                <thead className="bg-bg-tertiary">
                  <tr>
                    <th scope="col" className="px-6 py-3 w-12">
                      <input
                        type="checkbox"
                        aria-label={t("Select all changes")}
                        checked={selected.length === errata.length}
                        onChange={(event) =>
                          setSelected(
                            event.target.checked ? errata.map((erratum) => erratum.logPks) : [],
                          )
                        }
                      />
                    </th>
                    <th scope="col" className={th}>
                      {t("Change")}
                    </th>
                    <th scope="col" className={th}>
                      {t("Changed by")}
                    </th>
                    <th scope="col" className={th}>
                      {t("Status")}
                    </th>
                    <th scope="col" className={`${th} text-right`}>
                      {t("Actions")}
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-bg-secondary divide-y divide-border">
                  {errata.map((erratum) => {
                    const title = erratum.sessionTitle;
                    const starLabel = erratum.important
                      ? t("Stop showing %(title)s first", { title })
                      : t("Show %(title)s first", { title });
                    return (
                      <tr key={erratum.logPks} className="hover:bg-bg-tertiary">
                        <td className="px-6 py-4">
                          <input
                            type="checkbox"
                            aria-label={t("Select %(title)s", { title })}
                            checked={selected.includes(erratum.logPks)}
                            onChange={(event) => toggle(erratum.logPks, event.target.checked)}
                          />
                        </td>
                        <td className="px-6 py-4 text-sm text-foreground">
                          <Change erratum={erratum} translate={translate} />
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground-muted">
                          {erratum.userName}
                          <span className="block text-xs">{erratum.created}</span>
                        </td>
                        <td className="px-6 py-4 text-sm">
                          {erratum.important && (
                            <span className="inline-flex items-center gap-1 mb-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-danger-bg text-danger-text">
                              <Icon icon={starSolid} className="w-3 h-3" />
                              {t("Important")}
                            </span>
                          )}
                          {erratum.acknowledgedByName ? (
                            <>
                              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-success-bg text-success-text">
                                {t("Announced")}
                              </span>
                              <span className="block mt-1 text-xs text-foreground-muted">
                                {t("by %(who)s", { who: erratum.acknowledgedByName })}
                              </span>
                            </>
                          ) : (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-warning-bg text-warning-text">
                              {t("To announce")}
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              aria-label={starLabel}
                              title={starLabel}
                              disabled={busy}
                              className={`btn btn-secondary text-sm${erratum.important ? " text-danger-text" : ""}`}
                              onClick={() =>
                                post("important", erratum.logPks, {
                                  important: erratum.important ? "0" : "1",
                                })
                              }
                            >
                              <Icon
                                icon={erratum.important ? starSolid : starOutline}
                                className="w-4 h-4"
                              />
                            </button>
                            {erratum.acknowledgedByName ? (
                              <button
                                type="button"
                                aria-label={t("Undo the announcement of %(title)s", { title })}
                                disabled={busy}
                                className="btn btn-secondary px-3 py-1.5 text-xs gap-1.5 rounded-xl"
                                onClick={() =>
                                  post("acknowledge", erratum.logPks, { acknowledged: "0" })
                                }
                              >
                                {t("Undo")}
                              </button>
                            ) : (
                              <button
                                type="button"
                                aria-label={t("Mark %(title)s as announced", { title })}
                                disabled={busy}
                                className="btn btn-primary px-3 py-1.5 text-xs gap-1.5 rounded-xl"
                                onClick={() =>
                                  post("acknowledge", erratum.logPks, { acknowledged: "1" })
                                }
                              >
                                {t("Mark as announced")}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pagination pages={pages} path={fullPath} translate={translate} />
          </div>
        ) : published ? (
          <div className="text-center py-8">
            <Icon
              icon={megaphoneOutline}
              className="w-10 h-10 mx-auto text-foreground-muted mb-2"
            />
            <h5 className="text-foreground-muted font-medium">
              {t("The agenda has not changed since it went public")}
            </h5>
          </div>
        ) : (
          <div className="text-center py-8">
            <Icon
              icon={megaphoneOutline}
              className="w-10 h-10 mx-auto text-foreground-muted mb-2"
            />
            <h5 className="text-foreground-muted font-medium">
              {t("The agenda is not public yet")}
            </h5>
            <p className="mt-1 text-sm text-foreground-muted">
              {t(
                "Changes count as errata once the event is published — until then, edit the schedule freely.",
              )}
            </p>
            <div className="mt-4">
              <a href={`${base}/settings/`} className="btn btn-secondary px-4 py-2 text-sm">
                {t("Open event settings")}
              </a>
            </div>
          </div>
        )}
      </div>
    </PanelLayout>
  );
}
