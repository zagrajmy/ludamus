import { router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { DiscountEditForm } from "../../generated/DiscountEditForm";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

const control =
  "w-full border border-border rounded-lg px-4 py-2 bg-bg-secondary focus:outline-none focus:ring-2 focus:ring-primary";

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
  const error = (name: string) =>
    errors[name] !== undefined && (
      <p id={`id_${name}_error`} className="mt-1 text-sm text-danger">
        {errors[name]}
      </p>
    );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="discounts"
      title={t("Edit discount")}
      subtitle={`${chrome.event.name} · ${form.facilitator}`}
    >
      <form method="post" action={action} onSubmit={submit} className="card max-w-xl">
        <CsrfField />
        <div className="card-body space-y-4">
          <div>
            <label htmlFor="id_kind" className="block text-sm font-medium mb-1">
              {t("Kind")}
            </label>
            <select id="id_kind" name="kind" defaultValue={form.kind} className={control}>
              {kinds.map((kind) => (
                <option key={kind.value} value={kind.value}>
                  {kind.label}
                </option>
              ))}
            </select>
            {error("kind")}
          </div>
          <div>
            <label htmlFor="id_value" className="block text-sm font-medium mb-1">
              {t("Value")}
            </label>
            <input
              id="id_value"
              name="value"
              type="number"
              inputMode="decimal"
              step="any"
              min="0.01"
              required
              defaultValue={form.value}
              aria-invalid={errors.value !== undefined}
              className={control}
            />
            {error("value")}
          </div>
          <div>
            <label htmlFor="id_note" className="block text-sm font-medium mb-1">
              {t("Note")}
            </label>
            <textarea
              id="id_note"
              name="note"
              rows={3}
              maxLength={255}
              defaultValue={form.note}
              className={control}
            />
            {error("note")}
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t border-border px-6 py-3">
          <a href={back} className="btn btn-secondary px-4 py-2 text-sm">
            <span className="btn-label">{t("Cancel")}</span>
          </a>
          <button type="submit" className="btn btn-primary px-4 py-2 text-sm" disabled={busy}>
            <span className="btn-label">{t("Save")}</span>
          </button>
        </div>
      </form>
    </PanelLayout>
  );
}
