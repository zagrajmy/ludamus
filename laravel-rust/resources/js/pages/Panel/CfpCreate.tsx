import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import { cog6ToothOutline, plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

/** Django's `panel/cfp-create.html`: a new proposal category, by name. */
export default function CfpCreate({ shell, chrome }: { shell: ShellProps; chrome: Chrome }) {
  const { t, tc } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const [busy, setBusy] = useState(false);
  const base = `/panel/event/${chrome.event.slug}/cfp`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(event.currentTarget, submitter);
    router.post(`${base}/create/`, Object.fromEntries(data), {
      preserveState: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  const actions = (
    <div className="flex items-center space-x-3">
      <a href={`${base}/`} className="btn btn-secondary px-4 py-2 text-sm">
        <span className="btn-label">{t("Cancel")}</span>
      </a>
      <button
        type="submit"
        form="cfp-create-form"
        name="action"
        value="create"
        className="btn btn-secondary px-4 py-2 text-sm"
        disabled={busy}
      >
        <Icon icon={plusOutline} className="w-4 h-4" />
        <span className="btn-label">{t("Create")}</span>
      </button>
      <button
        type="submit"
        form="cfp-create-form"
        name="action"
        value="create_and_configure"
        className="btn btn-primary px-4 py-2 text-sm"
        disabled={busy}
      >
        <Icon icon={cog6ToothOutline} className="w-4 h-4" />
        <span className="btn-label">{t("Add and configure")}</span>
      </button>
    </div>
  );
  const error = errors.name;
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="session-config"
      title={t("New Category")}
      subtitle={`${chrome.event.name} · ${t("Session configuration")}`}
      actions={actions}
    >
      <div className="panel-bleed">
        <form id="cfp-create-form" method="post" onSubmit={submit} className="max-w-2xl">
          <CsrfField />
          <div className="card">
            <div className="card-body">
              <h3 className="text-lg font-semibold text-foreground mb-6">
                {t("Category Details")}
              </h3>
              <label
                className="block text-sm font-medium text-foreground-secondary mb-1"
                htmlFor="id_name"
              >
                {tc("place", "Name")}
              </label>
              <input
                type="text"
                name="name"
                id="id_name"
                aria-invalid={error !== undefined || undefined}
                aria-describedby={error !== undefined ? "id_name_error" : undefined}
                className={`w-full border ${error !== undefined ? "border-danger" : "border-border"} rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary`}
                placeholder={t("e.g., RPG Sessions, Workshops, Lectures")}
              />
              {error !== undefined && (
                <p id="id_name_error" className="mt-1 text-sm text-danger">
                  {error}
                </p>
              )}
            </div>
          </div>
        </form>
      </div>
    </PanelLayout>
  );
}
