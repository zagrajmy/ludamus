import { router } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { DisplayField } from "../../generated/DisplayField";
import type { ShellProps } from "../../layouts/Shell";

import { FIELD_OUTLINE_ICONS } from "../../components/field-icons";
import { Icon } from "../../components/Icon";
import { checkOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, settingsTabs } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { Checkbox } from "../../tessera/Checkbox";

/** Django's `panel/display-settings.html`: which public session fields show on cards. */
export default function DisplaySettings({
  shell,
  chrome,
  fields,
  hasAnyFields,
}: {
  shell: ShellProps;
  chrome: Chrome;
  fields: DisplayField[];
  hasAnyFields: boolean;
}) {
  const { t } = translator(shell.locale);
  const [busy, setBusy] = useState(false);
  const slug = chrome.event.slug;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const shown = new FormData(event.currentTarget).getAll("show_on_cards");
    router.post(
      `/panel/event/${slug}/settings/display/`,
      { show_on_cards: shown.join(",") },
      { preserveScroll: true, onStart: () => setBusy(true), onFinish: () => setBusy(false) },
    );
  };
  const save = (
    <Button form="display-settings-form" icon={checkOutline} disabled={busy}>
      {t("Save")}
    </Button>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="settings"
      title={t("Event Settings")}
      subtitle={chrome.event.name}
      actions={save}
    >
      <TabShell tabs={settingsTabs(slug, "display", t)}>
        <form id="display-settings-form" onSubmit={submit} className="max-w-2xl">
          <div className="card">
            <div className="card-body">
              <h3 className="text-lg font-semibold text-foreground mb-2">
                {t("Tags on session cards")}
              </h3>
              <p className="text-sm text-foreground-muted mb-6">
                {t(
                  "Public session fields show as tags on session cards. Untick a field to hide it.",
                )}
              </p>
              {fields.length > 0 ? (
                <div className="space-y-3">
                  {fields.map((field) => (
                    <label key={field.id} className="flex items-center">
                      <Checkbox
                        bare
                        name="show_on_cards"
                        value={field.id}
                        defaultChecked={field.showOnCards}
                        className="rounded border-border text-primary focus:ring-primary"
                      />
                      <span className="ml-2 text-sm text-foreground-secondary">
                        {FIELD_OUTLINE_ICONS[field.icon] !== undefined && (
                          <Icon
                            icon={FIELD_OUTLINE_ICONS[field.icon]}
                            className="w-4 h-4 inline mr-1 text-foreground-muted"
                          />
                        )}{" "}
                        {field.name}
                      </span>
                    </label>
                  ))}
                </div>
              ) : hasAnyFields ? (
                <>
                  <p className="text-sm text-foreground-muted italic mb-3">
                    {t(
                      "Every session field is private. Mark a field as shown on the public session card to make it available here.",
                    )}
                  </p>
                  <Button
                    href={`/panel/event/${slug}/cfp/session-fields/`}
                    visit
                    variant="secondary"
                    size="btn-sm"
                  >
                    {t("Go to session fields")}
                  </Button>
                </>
              ) : (
                <p className="text-sm text-foreground-muted italic">
                  {t("No session fields defined. Create session fields in the CFP section first.")}
                </p>
              )}
            </div>
          </div>
        </form>
      </TabShell>
    </PanelLayout>
  );
}
