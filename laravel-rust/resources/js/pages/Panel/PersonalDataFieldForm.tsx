import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { PersonalDataFieldForm as Field } from "../../generated/PersonalDataFieldForm";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { checkOutline, plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { Checkbox } from "../../tessera/Checkbox";
import { FieldError, FieldScope, FormErrors } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Label } from "../../tessera/Label";
import { Select } from "../../tessera/Select";
import { Textarea } from "../../tessera/Textarea";

const hint = "mt-1 text-sm text-foreground-muted";
const box = "rounded border-border text-primary focus:ring-primary";
const TEXT_KINDS = ["text", "discord"];

function Check({
  name,
  checked,
  tessera = false,
  children,
}: {
  name: string;
  checked: boolean;
  tessera?: boolean;
  children: ReactNode;
}) {
  if (tessera) {
    return <Checkbox name={name} id={`id_${name}`} defaultChecked={checked} label={children} />;
  }
  return (
    <label className="flex items-center">
      <Checkbox bare name={name} id={`id_${name}`} defaultChecked={checked} className={box} />
      <span className="ml-2 text-sm text-foreground-secondary">{children}</span>
    </label>
  );
}

/** Django's `panel/personal-data-field-create.html` and `-edit.html`: one host question. */
export default function PersonalDataFieldForm({
  shell,
  chrome,
  field,
}: {
  shell: ShellProps;
  chrome: Chrome;
  field: Field;
}) {
  const { t, tc } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const [fieldType, setFieldType] = useState(field.fieldType);
  const [busy, setBusy] = useState(false);
  const base = `/panel/event/${chrome.event.slug}/cfp/personal-data`;
  const editing = field.slug !== null;
  const action = editing ? `${base}/${field.slug}/edit/` : `${base}/create/`;
  const switchable = !editing || TEXT_KINDS.includes(field.fieldType);
  const choices = editing
    ? [
        ["text", t("Text")],
        ["discord", t("Discord username")],
      ]
    : [
        ["text", t("Text")],
        ["select", t("Select")],
        ["checkbox", t("Checkbox")],
        ["discord", t("Discord username")],
      ];
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    router.post(action, Object.fromEntries(new FormData(event.currentTarget)), {
      preserveState: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  const title = editing ? t("Edit Personal Data Field") : t("New Personal Data Field");
  const actions = (
    <div className="flex items-center space-x-3">
      <Button href={`${base}/`} variant="secondary">
        {t("Cancel")}
      </Button>
      <Button
        form="personal-data-field-form"
        icon={editing ? checkOutline : plusOutline}
        disabled={busy}
      >
        {editing ? t("Save") : t("Create")}
      </Button>
    </div>
  );
  const isSelect = fieldType === "select";
  const isCheckbox = fieldType === "checkbox";
  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="session-config"
      title={title}
      subtitle={`${chrome.event.name} · ${t("Host Information")}`}
      actions={actions}
    >
      <div className="panel-bleed">
        <form id="personal-data-field-form" method="post" onSubmit={submit} className="max-w-2xl">
          <CsrfField />
          <div className="card">
            <div className="card-body">
              <h3 className="text-lg font-semibold text-foreground mb-6">{t("Field Details")}</h3>
              <FormErrors errors={[isCheckbox ? errors.is_required : undefined]} />
              <div className="space-y-6">
                <FieldScope name="name" error={errors.name}>
                  <div>
                    <Label look="legacy">{tc("place", "Name")}</Label>
                    <Input
                      look="legacy"
                      defaultValue={field.name}
                      placeholder={t("e.g., Email, Phone, Bio")}
                    />
                    <FieldError look="legacy" />
                  </div>
                </FieldScope>
                <FieldScope name="question" error={errors.question}>
                  <div>
                    <Label look="legacy">{t("Question")}</Label>
                    <Textarea
                      look="legacy"
                      rows={2}
                      defaultValue={field.question}
                      placeholder={t("e.g., What is your email address?")}
                    />
                    <p className={hint}>
                      {t("Full question text shown as the form label in the proposal wizard.")}
                    </p>
                    <FieldError look="legacy" />
                  </div>
                </FieldScope>
                {switchable ? (
                  <FieldScope name="field_type" error={errors.field_type}>
                    <div>
                      <Label look="legacy">{t("Field Type")}</Label>
                      <Select
                        value={fieldType}
                        onChange={(event) => setFieldType(event.target.value)}
                        options={choices.map(([value, text]) => ({ value, label: text }))}
                      />
                      <FieldError look="legacy" />
                      {editing && (
                        <p className={hint}>
                          {t(
                            "Discord username fields are prefilled from the proposer's profile. Answers already given are kept.",
                          )}
                        </p>
                      )}
                    </div>
                  </FieldScope>
                ) : (
                  <div>
                    <span className="block text-sm font-medium text-foreground-secondary mb-1">
                      {t("Field Type")}
                    </span>
                    <div className="w-full bg-bg-tertiary border border-border rounded-lg px-4 py-2 text-foreground-secondary">
                      {isSelect ? t("Select") : t("Checkbox")}
                    </div>
                    <p className="mt-1 text-sm text-foreground-muted">
                      {t("Field type cannot be changed after creation.")}
                    </p>
                  </div>
                )}
                <div id="options-container" hidden={!isSelect}>
                  <FieldScope name="options" error={errors.options}>
                    <Label look="legacy">{t("Options")}</Label>
                    <Textarea
                      look="legacy"
                      rows={5}
                      defaultValue={field.options}
                      disabled={!isSelect}
                      placeholder={t("One option per line")}
                    />
                    <FieldError look="legacy" />
                  </FieldScope>
                  <p className={hint}>
                    {editing
                      ? t("Enter one option per line.")
                      : t("Enter one option per line (for Select fields only).")}
                  </p>
                  <fieldset className="mt-4 flex flex-col gap-3" disabled={!isSelect}>
                    <Check
                      name="is_multiple"
                      tessera={editing}
                      checked={field.flags.includes("multiple")}
                    >
                      {t("Allow multiple selections")}
                    </Check>
                    <Check
                      name="allow_custom"
                      tessera={editing}
                      checked={field.flags.includes("custom")}
                    >
                      {t("Allow custom values")}
                    </Check>
                  </fieldset>
                </div>
                <div id="max-length-container" hidden={isCheckbox}>
                  <FieldScope name="max_length" error={errors.max_length}>
                    <Label look="legacy">{t("Max Length")}</Label>
                    <Input
                      look="legacy"
                      type="number"
                      min={0}
                      defaultValue={String(field.maxLength)}
                      disabled={isCheckbox}
                    />
                    <p className={hint}>
                      {t(
                        "Maximum number of characters allowed (0 = no limit). Applies to text fields and custom value inputs.",
                      )}
                    </p>
                    <FieldError look="legacy" />
                  </FieldScope>
                </div>
                <FieldScope name="help_text">
                  <div>
                    <Label look="legacy">{t("Help Text")}</Label>
                    <Textarea
                      look="legacy"
                      rows={2}
                      defaultValue={field.helpText}
                      placeholder={t("Optional guidance for proposal submitters")}
                    />
                    <p className={hint}>
                      {t(
                        "Supports markdown (links, bold). Shown below the field in the proposal form.",
                      )}
                    </p>
                  </div>
                </FieldScope>
                <Check name="is_public" checked={field.flags.includes("public")}>
                  {t("Show on public session card")}
                </Check>
                <fieldset id="required-container" hidden={isCheckbox} disabled={isCheckbox}>
                  <Check name="is_required" checked={field.flags.includes("required")}>
                    {t("Required")}
                  </Check>
                  <FieldScope name="is_required" error={errors.is_required}>
                    <FieldError look="legacy" />
                  </FieldScope>
                </fieldset>
                <FieldScope name="order" error={errors.order}>
                  <div>
                    <Label look="legacy">{t("Order")}</Label>
                    <Input
                      bare
                      type="number"
                      min={0}
                      defaultValue={String(field.order)}
                      className="w-32 border border-border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary aria-invalid:border-danger"
                    />
                    <p className={hint}>{t("Lower numbers are asked first.")}</p>
                    <FieldError look="legacy" />
                  </div>
                </FieldScope>
              </div>
            </div>
          </div>
        </form>
      </div>
    </PanelLayout>
  );
}
