import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { DiscountRuleForm as Form } from "../../generated/DiscountRuleForm";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import { checkOutline } from "../../components/icons";
import { required } from "../../components/RequiredMark";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, settingsTabs } from "../../layouts/Panel";

const control =
  "w-full border rounded-lg px-4 py-2 bg-bg-primary focus:outline-none focus:ring-2 focus:ring-primary";

type Errors = Record<string, string | undefined>;

function NumberField({
  name,
  label,
  help,
  value,
  min,
  max,
  step,
  errors,
}: {
  name: string;
  label: ReactNode;
  help: string;
  value: string;
  min: number;
  max?: number;
  step?: number;
  errors: Errors;
}) {
  const id = `id_${name}`;
  const error = errors[name];
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-foreground-secondary mb-1">
        {label}
      </label>
      <input
        id={id}
        name={name}
        type="number"
        inputMode="numeric"
        required
        min={min}
        max={max}
        step={step}
        defaultValue={value}
        aria-invalid={error !== undefined}
        aria-describedby={`${id}_help${error === undefined ? "" : ` ${id}_error`}`}
        className={`${control} ${error === undefined ? "border-border" : "border-danger"}`}
      />
      {error !== undefined && (
        <p id={`${id}_error`} className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
      <p id={`${id}_help`} className="mt-1 text-xs text-foreground-muted">
        {help}
      </p>
    </div>
  );
}

function Card({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <div className="card">
      <div className="card-body">
        <h2 className="text-lg font-semibold text-foreground mb-2">{title}</h2>
        {intro !== undefined && <p className="text-sm text-foreground-muted mb-6">{intro}</p>}
        <div className="space-y-6">{children}</div>
      </div>
    </div>
  );
}

/** Django's `panel/discount-rule-form.html`: one rule's condition and percent. */
export default function DiscountRuleForm({
  shell,
  chrome,
  form,
  methods,
}: {
  shell: ShellProps;
  chrome: Chrome;
  form: Form;
  methods: Choice[];
}) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Errors;
  const [busy, setBusy] = useState(false);
  const base = `/panel/event/${chrome.event.slug}/settings/discounts`;
  const action = form.id === null ? `${base}/create/` : `${base}/${form.id}/edit/`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(action, Object.fromEntries(new FormData(event.currentTarget)), {
      preserveState: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  const title = form.id === null ? t("Add discount rule") : t("Edit discount rule");
  const actions = (
    <div className="flex items-center gap-3">
      <a href={`${base}/`} className="btn btn-secondary px-4 py-2 text-sm">
        <span className="btn-label">{t("Cancel")}</span>
      </a>
      <button
        type="submit"
        form="discount-rule-form"
        className="btn btn-primary px-4 py-2 text-sm"
        disabled={busy}
      >
        <Icon icon={checkOutline} className="w-4 h-4" />
        <span className="btn-label">{t("Save rule")}</span>
      </button>
    </div>
  );
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="settings"
      title={title}
      subtitle={`${chrome.event.name} · ${t("Discounts")}`}
      actions={actions}
    >
      <TabShell tabs={settingsTabs(chrome.event.slug, "discounts", t)}>
        <form
          id="discount-rule-form"
          method="post"
          action={action}
          onSubmit={submit}
          className="max-w-2xl space-y-6"
        >
          <CsrfField />
          <Card
            title={t("When the rule applies")}
            intro={t("Only program scheduled in the agenda counts towards the rule.")}
          >
            <fieldset aria-describedby="id_method_help">
              <legend className="block text-sm font-medium text-foreground-secondary mb-2">
                {t("What counts")}
              </legend>
              <div className="space-y-2">
                {methods.map((method) => (
                  <label key={method.value} className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="method"
                      value={method.value}
                      defaultChecked={form.method === method.value}
                    />
                    {method.label}
                  </label>
                ))}
              </div>
              {errors.method !== undefined && (
                <p className="mt-1 text-sm text-danger">{errors.method}</p>
              )}
              <p id="id_method_help" className="mt-1 text-xs text-foreground-muted">
                {t(
                  "Started hours round the creator's total scheduled time up: 1 h 50 min counts as 2.",
                )}
              </p>
            </fieldset>
            <NumberField
              name="quantity"
              label={required(t, t("At least"))}
              help={t("How many hours or program points the creator has to reach.")}
              value={form.quantity}
              min={1}
              errors={errors}
            />
          </Card>
          <Card title={t("What the creator gets")}>
            <NumberField
              name="percent"
              label={required(t, t("Discount"))}
              help={t("Percentage taken off the ticket price.")}
              value={form.percent}
              min={0}
              max={100}
              step={10}
              errors={errors}
            />
            <NumberField
              name="order"
              label={required(t, t("Order"))}
              help={t("Rules are checked from the lowest number; the first match wins.")}
              value={form.order}
              min={0}
              errors={errors}
            />
          </Card>
        </form>
      </TabShell>
    </PanelLayout>
  );
}
