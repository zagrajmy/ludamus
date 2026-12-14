import type { ReactNode } from "react";

import type { ImportIntegration } from "../generated/ImportIntegration";
import type { ShellProps } from "../layouts/Shell";

import { translator } from "../i18n";
import { type Chrome, PanelLayout, TabShell } from "../layouts/Panel";

export type ImportTab = "proposal" | "review" | "json" | "run" | "log";

/** Django's `panel/_import_tabs.html`. */
function importTabs(base: string, active: ImportTab, t: (msgid: string) => string) {
  return (
    [
      ["proposal", `${base}/`, t("Summary")],
      ["review", `${base}/review/`, t("Review")],
      ["json", `${base}/json/`, t("JSON")],
      ["run", `${base}/run/`, t("Import run")],
      ["log", `${base}/log/`, t("Log")],
    ] as const
  ).map(([key, href, label]) => ({ key, href, label, active: key === active }));
}

/** The address of an import integration's tabs and actions. */
export function importBase(slug: string, integration: ImportIntegration) {
  return `/panel/event/${slug}/import/${integration.id}`;
}

/** Django's import pages around their tab: the tabs when there is an integration, the
 * empty state when the event has none. */
export function ImportShell({
  shell,
  chrome,
  integration,
  tab,
  actions,
  children,
}: {
  shell: ShellProps;
  chrome: Chrome;
  integration: ImportIntegration | null;
  tab: ImportTab;
  actions?: ReactNode;
  children: (integration: ImportIntegration, base: string) => ReactNode;
}) {
  const { t } = translator(shell.locale);
  const layout = (body: ReactNode) => (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="import"
      title={t("Google Docs Import")}
      subtitle={chrome.event.name}
      actions={integration === null ? undefined : actions}
    >
      {body}
    </PanelLayout>
  );
  if (integration === null) {
    return layout(
      <div className="tab-shell-body flex-1 bg-bg-secondary px-3 py-4 sm:px-4 sm:py-6 lg:px-6">
        <div className="card p-8 text-center">
          <p className="text-foreground-muted">
            {t(
              "No import integrations yet. Add one in Settings → Integrations to import proposals from an external form.",
            )}
          </p>
        </div>
      </div>,
    );
  }
  const base = importBase(chrome.event.slug, integration);
  return layout(<TabShell tabs={importTabs(base, tab, t)}>{children(integration, base)}</TabShell>);
}

/** A form's fields as Django's `QueryDict` holds them: a repeated name keeps every value. */
export function formFields(form: HTMLFormElement, submitter?: HTMLElement | null) {
  const data = new FormData(form, submitter ?? null);
  const fields: Record<string, string | string[]> = {};
  for (const [key, raw] of data.entries()) {
    if (key === "csrfmiddlewaretoken") continue;
    const value = String(raw);
    const held = fields[key];
    if (held === undefined) fields[key] = value;
    else if (Array.isArray(held)) held.push(value);
    else fields[key] = [held, value];
  }
  return fields;
}
