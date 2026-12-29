import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { DiscountEditForm } from "../../generated/DiscountEditForm";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { Field } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Select } from "../../tessera/Select";
import { Textarea } from "../../tessera/Textarea";

/** Django's `panel/discounts/edit.html`: one facilitator's discount. */
export default function DiscountEdit({
  shell,
  chrome,
  form,
  kinds,
  back,
}: {
  shell: ShellProps;
  chrome: Chrome;
  form: DiscountEditForm;
  kinds: Choice[];
  back: string;
}) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const [busy, setBusy] = useState(false);
  const action = `/panel/event/${chrome.event.slug}/discounts/${form.id}/edit/`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(
      action,
      { ...Object.fromEntries(new FormData(event.currentTarget)), next: back },
      {
        preserveState: true,
        onStart: () => setBusy(true),
        onFinish: () => setBusy(false),
      },
    );
  };
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="discounts"
      title={t("Edit discount")}
      subtitle={`${chrome.event.name} · ${form.facilitator}`}
    >
      <div className="panel-bleed">
        <div className="card card-body max-w-xl">
          <form method="post" action={action} onSubmit={submit} className="space-y-4">
            <CsrfField />
            <Field name="kind" label={t("Kind")} error={errors.kind} required>
              <Select defaultValue={form.kind} options={kinds} />
            </Field>
            <Field name="value" label={t("Value")} error={errors.value} required>
              <Input
                type="number"
                inputMode="decimal"
                step="any"
                min="0.01"
                defaultValue={form.value}
              />
            </Field>
            <Field name="note" label={t("Note")} error={errors.note}>
              <Textarea rows={3} maxLength={255} defaultValue={form.note} />
            </Field>
            <div className="flex justify-end gap-2 pt-4 border-t border-border">
              <Button href={back} variant="secondary">
                {t("Cancel")}
              </Button>
              <Button disabled={busy}>{t("Save")}</Button>
            </div>
          </form>
        </div>
      </div>
    </PanelLayout>
  );
}
