import { router } from "@inertiajs/react";
import { useState } from "react";

import type { SessionFieldSummary as Field } from "../../generated/SessionFieldSummary";
import type { ShellProps } from "../../layouts/Shell";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FIELD_ICONS } from "../../components/field-icons";
import { Icon } from "../../components/Icon";
import { lockClosedMicro, plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, cfpTabs } from "../../layouts/Panel";

const th = "px-6 py-3 text-left text-xs font-medium text-foreground-muted uppercase tracking-wider";
const tag = "ml-1 inline-flex items-center px-2 py-0.5 rounded text-xs font-medium";

/** Django's `panel/session-fields.html`: what each proposal is asked, and which categories ask. */
export default function SessionFields({
  shell,
  chrome,
  fields,
}: {
  shell: ShellProps;
  chrome: Chrome;
  fields: Field[];
}) {
  const { t, tc } = translator(shell.locale);
  const [pending, setPending] = useState<string | null>(null);
  const base = `/panel/event/${chrome.event.slug}/cfp/session-fields`;
  const typeLabel = (field: Field) =>
    ({
      text: t("Text"),
      select: t("Select"),
      checkbox: t("Checkbox"),
    })[field.fieldType];
  const actions = (
    <a href={`${base}/create/`} className="btn btn-primary px-4 py-2 text-sm">
      <Icon icon={plusOutline} className="w-4 h-4" />
      <span className="btn-label">{t("New Field")}</span>
    </a>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="session-config"
      title={t("Session configuration")}
      subtitle={chrome.event.name}
      actions={actions}
    >
      <TabShell tabs={cfpTabs(chrome.event.slug, "session", t)}>
        <div className="mb-6">
          <h2 className="text-sm font-semibold">{t("What are Session Fields?")}</h2>
          <p className="text-sm text-foreground-muted mt-1">
            {t(
              "Session fields collect information about each session proposal. Examples: game system, genre, difficulty level, language. Unlike host data, session fields are filled separately for each proposal.",
            )}
          </p>
          <p className="text-sm text-foreground-muted mt-2">
            {t(
              "After creating fields here, configure which ones are required or optional in each category's settings.",
            )}
          </p>
        </div>
        {fields.length > 0 ? (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="min-w-full divide-y divide-border">
              <thead className="bg-bg-tertiary">
                <tr>
                  <th scope="col" className={th}>
                    {tc("place", "Name")}
                  </th>
                  <th scope="col" className={th}>
                    {t("Type")}
                  </th>
                  <th scope="col" className={th}>
                    {t("Usage")}
                  </th>
                  <th scope="col" className={`${th} text-right`}>
                    {t("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="bg-bg-secondary divide-y divide-border">
                {fields.map((field) => (
                  <tr key={field.slug} className="hover:bg-bg-tertiary">
                    <td className="px-6 py-4 text-sm font-medium text-foreground max-w-xs truncate">
                      {FIELD_ICONS[field.icon] !== undefined && (
                        <Icon
                          icon={FIELD_ICONS[field.icon]}
                          className="w-4 h-4 inline mr-1 text-foreground-muted"
                        />
                      )}
                      {field.name}
                      {field.isPublic ? (
                        <span className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-success-bg text-success-text">
                          {t("public")}
                        </span>
                      ) : (
                        <span className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-bg-tertiary text-foreground-muted">
                          <Icon icon={lockClosedMicro} className="w-3 h-3" />
                          {t("organizers only")}
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground-muted">
                      {typeLabel(field)}
                      {field.fieldType === "select" && (
                        <>
                          {" "}
                          <span className="text-foreground-muted">({field.options})</span>
                          {field.isMultiple && (
                            <span className={`${tag} bg-info-bg text-info-text`}>
                              {t("Multiple")}
                            </span>
                          )}
                          {field.allowCustom && (
                            <span className={`${tag} bg-success-bg text-success-text`}>
                              {t("Custom")}
                            </span>
                          )}
                        </>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground-muted">
                      {field.required + field.optional > 0 ? (
                        [
                          field.required > 0 ? `${field.required} ${t("required")}` : "",
                          field.optional > 0 ? `${field.optional} ${t("optional")}` : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      ) : (
                        <span className="text-foreground-muted italic">{t("Not used")}</span>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium">
                      <a
                        href={`${base}/${field.slug}/edit/`}
                        data-row-action
                        className="text-primary hover:text-primary/80 mr-4"
                      >
                        {t("Edit")}
                      </a>
                      {field.undeletable !== null ? (
                        <span className="text-sm text-foreground-muted">{field.undeletable}</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setPending(field.slug)}
                          className="text-sm text-danger hover:text-danger/80"
                        >
                          {t("Delete")}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card p-8 text-center">
            <p className="text-foreground-muted">
              {t("No session fields defined. Add fields to classify sessions.")}
            </p>
            <a href={`${base}/create/`} className="btn btn-primary mt-4">
              <Icon icon={plusOutline} className="w-4 h-4" />
              <span className="btn-label">{t("New Field")}</span>
            </a>
          </div>
        )}
      </TabShell>
      <ConfirmDialog
        open={pending !== null}
        message={t("Are you sure you want to delete this field?")}
        labels={{ title: t("Please confirm"), cancel: t("Cancel"), confirm: t("Confirm") }}
        onClose={() => setPending(null)}
        onConfirm={() => {
          if (pending) router.post(`${base}/${pending}/do/delete`);
        }}
      />
    </PanelLayout>
  );
}
