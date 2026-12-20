import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { PersonalDataFieldForm as Field } from "../../generated/PersonalDataFieldForm";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { Icon } from "../../components/Icon";
import { checkOutline, plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

const input =
  "w-full border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary aria-invalid:border-danger border-border";
const label = "block text-sm font-medium text-foreground-secondary mb-1";
const hint = "mt-1 text-sm text-foreground-muted";
const box = "rounded border-border text-primary focus:ring-primary";
const TEXT_KINDS = ["text", "discord"];

function FieldError({ id, message }: { id: string; message: string | undefined }) {
  if (message === undefined) return null;
  return (
    <p id={`${id}_error`} className="mt-1 text-sm text-danger">
      {message}
    </p>
  );
}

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
      <input
        type="checkbox"
        name={name}
        id={`id_${name}`}
        defaultChecked={checked}
        className={box}
      />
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
  const invalid = (name: string) =>
    errors[name] === undefined
      ? {}
      : { "aria-invalid": true, "aria-describedby": `id_${name}_error` };
  const title = editing ? t("Edit Personal Data Field") : t("New Personal Data Field");
  const actions = (
    <div className="flex items-center space-x-3">
      <a href={`${base}/`} className="btn btn-secondary px-4 py-2 text-sm">
        <span className="btn-label">{t("Cancel")}</span>
      </a>
      <button
        type="submit"
        form="personal-data-field-form"
        className="btn btn-primary px-4 py-2 text-sm"
        disabled={busy}
      >
        <Icon icon={editing ? checkOutline : plusOutline} className="w-4 h-4" />
        <span className="btn-label">{editing ? t("Save") : t("Create")}</span>
      </button>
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
              {errors.is_required !== undefined && isCheckbox && (
                <div
                  role="alert"
                  className="mb-4 rounded-lg bg-danger-bg p-3 text-sm text-danger-text"
                >
                  {errors.is_required}
                </div>
              )}
              <div className="space-y-6">
                <div>
                  <label className={label} htmlFor="id_name">
                    {tc("place", "Name")}
                  </label>
                  <input
                    type="text"
                    name="name"
                    id="id_name"
                    defaultValue={field.name}
                    className={input}
                    placeholder={t("e.g., Email, Phone, Bio")}
                    {...invalid("name")}
                  />
                  <FieldError id="id_name" message={errors.name} />
                </div>
                <div>
                  <label className={label} htmlFor="id_question">
                    {t("Question")}
                  </label>
                  <textarea
                    name="question"
                    id="id_question"
                    rows={2}
                    defaultValue={field.question}
                    className={input}
                    placeholder={t("e.g., What is your email address?")}
                    {...invalid("question")}
                  />
                  <p className={hint}>
                    {t("Full question text shown as the form label in the proposal wizard.")}
                  </p>
                  <FieldError id="id_question" message={errors.question} />
                </div>
                {switchable ? (
                  <div>
                    <label className={label} htmlFor="id_field_type">
                      {t("Field Type")}
                    </label>
                    <select
                      name="field_type"
                      id="id_field_type"
                      value={fieldType}
                      onChange={(event) => setFieldType(event.target.value)}
                      className="w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground"
                      {...invalid("field_type")}
                    >
                      {choices.map(([value, text]) => (
                        <option key={value} value={value}>
                          {text}
                        </option>
                      ))}
                    </select>
                    <FieldError id="id_field_type" message={errors.field_type} />
                    {editing && (
                      <p className={hint}>
                        {t(
                          "Discord username fields are prefilled from the proposer's profile. Answers already given are kept.",
                        )}
                      </p>
                    )}
                  </div>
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
                  <label className={label} htmlFor="id_options">
                    {t("Options")}
                  </label>
                  <textarea
                    name="options"
                    id="id_options"
                    rows={5}
                    defaultValue={field.options}
                    disabled={!isSelect}
                    className={input}
                    placeholder={t("One option per line")}
                    {...invalid("options")}
                  />
                  <FieldError id="id_options" message={errors.options} />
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
                  <label className={label} htmlFor="id_max_length">
                    {t("Max Length")}
                  </label>
                  <input
                    type="number"
                    name="max_length"
                    id="id_max_length"
                    min={0}
                    defaultValue={field.maxLength}
                    disabled={isCheckbox}
                    className={input}
                    {...invalid("max_length")}
                  />
                  <p className={hint}>
                    {t(
                      "Maximum number of characters allowed (0 = no limit). Applies to text fields and custom value inputs.",
                    )}
                  </p>
                  <FieldError id="id_max_length" message={errors.max_length} />
                </div>
                <div>
                  <label className={label} htmlFor="id_help_text">
                    {t("Help Text")}
                  </label>
                  <textarea
                    name="help_text"
                    id="id_help_text"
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
                <Check name="is_public" checked={field.flags.includes("public")}>
                  {t("Show on public session card")}
                </Check>
                <fieldset id="required-container" hidden={isCheckbox} disabled={isCheckbox}>
                  <Check name="is_required" checked={field.flags.includes("required")}>
                    {t("Required")}
                  </Check>
                  <FieldError id="id_is_required" message={errors.is_required} />
                </fieldset>
                <div>
                  <label className={label} htmlFor="id_order">
                    {t("Order")}
                  </label>
                  <input
                    type="number"
                    name="order"
                    id="id_order"
                    min={0}
                    defaultValue={field.order}
                    className="w-32 border border-border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary aria-invalid:border-danger"
                    {...invalid("order")}
                  />
                  <p className={hint}>{t("Lower numbers are asked first.")}</p>
                  <FieldError id="id_order" message={errors.order} />
                </div>
              </div>
            </div>
          </div>
        </form>
      </div>
    </PanelLayout>
  );
}
