import { router } from "@inertiajs/react";
import { useState } from "react";

import type { ShellProps } from "../../layouts/Shell";

import { ConfirmDialog } from "../../components/ConfirmDialog";
import { Icon } from "../../components/Icon";
import { lockClosedMicro, plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, cfpTabs } from "../../layouts/Panel";

type Flag = "multiple" | "custom" | "public" | "required";

type Field = {
  name: string;
  slug: string;
  fieldType: "text" | "select" | "checkbox" | "discord";
  options: number;
  flags: Flag[];
  answers: number;
  undeletable: string | null;
};

const th = "px-6 py-3 text-left text-xs font-medium text-foreground-muted uppercase tracking-wider";
const tag = "ml-1 inline-flex items-center px-2 py-0.5 rounded text-xs font-medium";

/** Django's `panel/personal-data-fields.html`: what every proposer is asked once. */
export default function PersonalDataFields({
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
  const base = `/panel/event/${chrome.event.slug}/cfp/personal-data`;
  const typeLabel = (field: Field) =>
    ({
      text: t("Text"),
      select: t("Select"),
      checkbox: t("Checkbox"),
      discord: t("Discord username"),
    })[field.fieldType];
  const actions = (
    <a href={`${base}/create/`} className="btn btn-primary">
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
      <TabShell tabs={cfpTabs(chrome.event.slug, "host", t)}>
        <div className="mb-6">
          <h2 className="text-sm font-semibold">{t("What are Host Data Fields?")}</h2>
          <p className="text-sm text-foreground-muted mt-1">
            {t(
              "Host data fields collect contact and personal information from session hosts when they submit proposals. Examples: email address, phone number, Discord username. Every proposer at the event is asked the same questions once, whatever they propose.",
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
                    {t("Answers")}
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
                      {field.name}
                      {field.flags.includes("public") ? (
                        <span className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-success-bg text-success-text">
                          {t("public")}
                        </span>
                      ) : (
                        <span className="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-bg-tertiary text-foreground-muted">
                          <Icon icon={lockClosedMicro} className="w-3 h-3" />
                          {t("organizers only")}
                        </span>
                      )}
                      {field.flags.includes("required") && (
                        <span className={`${tag} bg-warning-bg text-warning-text`}>
                          {t("Required")}
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground-muted">
                      {typeLabel(field)}
                      {field.fieldType === "select" && (
                        <>
                          {" "}
                          <span className="text-foreground-muted">({field.options})</span>
                          {field.flags.includes("multiple") && (
                            <span className={`${tag} bg-info-bg text-info-text`}>
                              {t("Multiple")}
                            </span>
                          )}
                          {field.flags.includes("custom") && (
                            <span className={`${tag} bg-success-bg text-success-text`}>
                              {t("Custom")}
                            </span>
                          )}
                        </>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-foreground-muted">
                      {field.answers > 0 ? (
                        field.answers
                      ) : (
                        <span className="text-foreground-muted italic">{t("No answers yet")}</span>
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
              {t("No personal data fields defined. Add fields to collect host information.")}
            </p>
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
