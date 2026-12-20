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

const input =
  "w-full border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary aria-invalid:border-danger border-border";
const label = "block text-sm font-medium text-foreground-secondary mb-1";
const hint = "mt-1 text-sm text-foreground-muted";
const box = "rounded border-border text-primary focus:ring-primary";
const TEXT_KINDS = ["text", "discord"];

const errorClass = "mt-1 text-sm text-danger";

function Check({
  name,
  checked,
  children,
}: {
  name: string;
  checked: boolean;
  children: ReactNode;
}) {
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
  // NOTE: Django lets an edit switch only between the text kinds; other types are fixed.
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
                    <Label bare className={label}>
                      {tc("place", "Name")}
                    </Label>
                    <Input
                      bare
                      defaultValue={field.name}
                      className={input}
                      placeholder={t("e.g., Email, Phone, Bio")}
                    />
                    <FieldError bare className={errorClass} />
                  </div>
                </FieldScope>
                <FieldScope name="question" error={errors.question}>
                  <div>
                    <Label bare className={label}>
                      {t("Question")}
                    </Label>
                    <Textarea
                      bare
                      rows={2}
                      defaultValue={field.question}
                      className={input}
                      placeholder={t("e.g., What is your email address?")}
                    />
                    <p className={hint}>
                      {t("Full question text shown as the form label in the proposal wizard.")}
                    </p>
                    <FieldError bare className={errorClass} />
                  </div>
                </FieldScope>
                {switchable ? (
                  <FieldScope name="field_type" error={errors.field_type}>
                    <div>
                      <Label bare className={label}>
                        {t("Field Type")}
                      </Label>
                      <Select
                        value={fieldType}
                        onChange={(event) => setFieldType(event.target.value)}
                        options={choices.map(([value, text]) => ({ value, label: text }))}
                      />
                      <FieldError bare className={errorClass} />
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
                    <span className={label}>{t("Field Type")}</span>
                    {isSelect ? t("Select") : t("Checkbox")}
                    <p className="mt-1 text-sm text-foreground-muted">
                      {t("Field type cannot be changed after creation.")}
                    </p>
                  </div>
                )}
                <div id="options-container" hidden={!isSelect}>
                  <FieldScope name="options" error={errors.options}>
                    <Label bare className={label}>
                      {t("Options")}
                    </Label>
                    <Textarea
                      bare
                      rows={5}
                      defaultValue={field.options}
                      disabled={!isSelect}
                      className={input}
                      placeholder={t("One option per line")}
                    />
                    <FieldError bare className={errorClass} />
                  </FieldScope>
                  <p className={hint}>{t("Enter one option per line (for Select fields only).")}</p>
                  <fieldset className="mt-4 space-y-3" disabled={!isSelect}>
                    <Check name="is_multiple" checked={field.flags.includes("multiple")}>
                      {t("Allow multiple selections")}
                    </Check>
                    <Check name="allow_custom" checked={field.flags.includes("custom")}>
                      {t("Allow custom values")}
                    </Check>
                  </fieldset>
                </div>
                <div id="max-length-container" hidden={isCheckbox}>
                  <FieldScope name="max_length" error={errors.max_length}>
                    <Label bare className={label}>
                      {t("Max Length")}
                    </Label>
                    <Input
                      bare
                      type="number"
                      min={0}
                      defaultValue={String(field.maxLength)}
                      disabled={isCheckbox}
                      className={input}
                    />
                    <p className={hint}>
                      {t(
                        "Maximum number of characters allowed (0 = no limit). Applies to text fields and custom value inputs.",
                      )}
                    </p>
                    <FieldError bare className={errorClass} />
                  </FieldScope>
                </div>
                <FieldScope name="help_text">
                  <div>
                    <Label bare className={label}>
                      {t("Help Text")}
                    </Label>
                    <Textarea
                      bare
                      rows={2}
                      defaultValue={field.helpText}
                      className={input}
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
                    <FieldError bare className={errorClass} />
                  </FieldScope>
                </fieldset>
                <FieldScope name="order" error={errors.order}>
                  <div>
                    <Label bare className={label}>
                      {t("Order")}
                    </Label>
                    <Input
                      bare
                      type="number"
                      min={0}
                      defaultValue={String(field.order)}
                      className="w-32 border border-border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary aria-invalid:border-danger"
                    />
                    <p className={hint}>{t("Lower numbers are asked first.")}</p>
                    <FieldError bare className={errorClass} />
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
