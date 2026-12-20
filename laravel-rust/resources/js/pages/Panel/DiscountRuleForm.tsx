import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { DiscountRuleForm as Form } from "../../generated/DiscountRuleForm";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { checkOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout, TabShell, settingsTabs } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { Field, FieldError, FieldScope, FormErrors, HelpText } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Legend } from "../../tessera/Label";
import { Radio } from "../../tessera/Radio";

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
  label: string;
  help: string;
  value: string;
  min: number;
  max?: number;
  step?: number;
  errors: Errors;
}) {
  return (
    <Field name={name} label={label} help={help} error={errors[name]} required>
      <Input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={step}
        defaultValue={value}
      />
    </Field>
  );
}

function Card({
  title,
  intro,
  grid = false,
  children,
}: {
  title: string;
  intro?: string;
  grid?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="card">
      <div className="card-body">
        <h2 className="text-lg font-semibold text-foreground mb-2">{title}</h2>
        {intro !== undefined && <p className="text-sm text-foreground-muted mb-6">{intro}</p>}
        <div className={grid ? "grid grid-cols-1 sm:grid-cols-2 gap-6" : "space-y-6"}>
          {children}
        </div>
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
      <Button href={`${base}/`} variant="secondary">
        {t("Cancel")}
      </Button>
      <Button form="discount-rule-form" icon={checkOutline} disabled={busy}>
        {t("Save rule")}
      </Button>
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
          <FormErrors errors={[errors.__all__]} />
          <Card
            title={t("When the rule applies")}
            intro={t("Only program scheduled in the agenda counts towards the rule.")}
          >
            <fieldset>
              <Legend>{t("What counts")}</Legend>
              <div className="mt-2 space-y-1" aria-describedby="id_method_help">
                {methods.map((method, index) => (
                  <label key={method.value} className="flex items-center cursor-pointer">
                    <Radio
                      bare
                      id={`id_method_${index}`}
                      className="w-4 h-4 rounded border border-border accent-primary focus:ring-1 focus:ring-offset-0"
                      name="method"
                      value={method.value}
                      defaultChecked={form.method === method.value}
                    />
                    <span className="ml-2 text-sm text-foreground">{method.label}</span>
                  </label>
                ))}
              </div>
              <FieldScope name="method" error={errors.method}>
                <HelpText>
                  {t(
                    "Started hours round the creator's total scheduled time up: 1 h 50 min counts as 2.",
                  )}
                </HelpText>
                <FieldError />
              </FieldScope>
            </fieldset>
            <NumberField
              name="quantity"
              label={t("At least")}
              help={t("How many hours or program points the creator has to reach.")}
              value={form.quantity}
              min={1}
              errors={errors}
            />
          </Card>
          <Card title={t("What the creator gets")} grid>
            <NumberField
              name="percent"
              label={t("Discount")}
              help={t("Percentage taken off the ticket price.")}
              value={form.percent}
              min={0}
              max={100}
              step={10}
              errors={errors}
            />
            <NumberField
              name="order"
              label={t("Order")}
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
