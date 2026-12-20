import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { cog6ToothOutline, plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { FieldError, FieldScope } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Label } from "../../tessera/Label";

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
      <Button href={`${base}/`} variant="secondary">
        {t("Cancel")}
      </Button>
      <Button
        form="cfp-create-form"
        name="action"
        value="create"
        variant="secondary"
        icon={plusOutline}
        disabled={busy}
      >
        {t("Create")}
      </Button>
      <Button
        form="cfp-create-form"
        name="action"
        value="create_and_configure"
        icon={cog6ToothOutline}
        disabled={busy}
      >
        {t("Add and configure")}
      </Button>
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
              <FieldScope name="name" error={error}>
                <Label bare className="block text-sm font-medium text-foreground-secondary mb-1">
                  {tc("place", "Name")}
                </Label>
                <Input
                  bare
                  className={`w-full border ${error !== undefined ? "border-danger" : "border-border"} rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary`}
                  placeholder={t("e.g., RPG Sessions, Workshops, Lectures")}
                />
                <FieldError bare className="mt-1 text-sm text-danger" />
              </FieldScope>
            </div>
          </div>
        </form>
      </div>
    </PanelLayout>
  );
}
