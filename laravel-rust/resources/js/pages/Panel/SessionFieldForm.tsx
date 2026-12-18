import { router, usePage } from "@inertiajs/react";
import { type FormEvent, type ReactNode, useState } from "react";

import type { SessionFieldCategory as Category } from "../../generated/SessionFieldCategory";
import type { SessionFieldForm as Field } from "../../generated/SessionFieldForm";
import type { SessionFieldRequirement as Requirement } from "../../generated/SessionFieldRequirement";
import type { SessionFieldType as FieldType } from "../../generated/SessionFieldType";
import type { ShellProps } from "../../layouts/Shell";

import { CsrfField } from "../../components/CsrfField";
import { FIELD_ICONS } from "../../components/field-icons";
import { Icon } from "../../components/Icon";
import { checkOutline, plusOutline } from "../../components/icons";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";

const input =
  "w-full border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary aria-invalid:border-danger border-border";
const label = "block text-sm font-medium text-foreground-secondary mb-1";
const hint = "mt-1 text-sm text-foreground-muted";
const box = "rounded border-border text-primary focus:ring-primary";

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

/** Django's `panel/session-field-create.html` and `-edit.html`: one question each proposal
 * answers, and how each category asks it. */
export default function SessionFieldForm({
  shell,
  chrome,
  field,
  categories,
}: {
  shell: ShellProps;
  chrome: Chrome;
  field: Field;
  categories: Category[];
}) {
  const { t, tc } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string | undefined>;
  const [fieldType, setFieldType] = useState<FieldType>(field.fieldType);
  const [asked, setAsked] = useState<Record<string, Requirement>>(() =>
    Object.fromEntries(categories.map((category) => [category.id, category.requirement])),
  );
  const [icon, setIcon] = useState(field.icon);
  const changeType = (next: FieldType) => {
    setFieldType(next);
    // NOTE: a checkbox cannot be required, so a category asking for it keeps it as optional.
    if (next === "checkbox") {
      setAsked((current) =>
        Object.fromEntries(
          Object.entries(current).map(([id, value]) => [
            id,
            value === "required" ? "optional" : value,
          ]),
        ),
      );
    }
  };
  const [busy, setBusy] = useState(false);
  const base = `/panel/event/${chrome.event.slug}/cfp/session-fields`;
  const editing = field.slug !== null;
  const action = editing ? `${base}/${field.slug}/edit/` : `${base}/create/`;
  const typeLabels: Record<FieldType, string> = {
    text: t("Text"),
    select: t("Select"),
    checkbox: t("Checkbox"),
  };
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
  const title = editing ? t("Edit Session Field") : t("New Session Field");
  const actions = (
    <div className="flex items-center space-x-3">
      <a href={`${base}/`} className="btn btn-secondary px-4 py-2 text-sm">
        <span className="btn-label">{t("Cancel")}</span>
      </a>
      <button
        type="submit"
        form="session-field-form"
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
      subtitle={`${chrome.event.name} · ${t("Session Information")}`}
      actions={actions}
    >
      <div className="panel-bleed">
        <form id="session-field-form" method="post" onSubmit={submit} className="max-w-2xl">
          <CsrfField />
          <div className="card">
            <div className="card-body">
              <h3 className="text-lg font-semibold text-foreground mb-6">{t("Field Details")}</h3>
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
                    placeholder={t("e.g., RPG System, Genre, Difficulty")}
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
                    placeholder={t("e.g., What RPG system will you use?")}
                    {...invalid("question")}
                  />
                  <p className={hint}>
                    {t("Full question text shown as the form label in the proposal wizard.")}
                  </p>
                  <FieldError id="id_question" message={errors.question} />
                </div>
                {editing ? (
                  <div>
                    <span className={label}>{t("Field Type")}</span>
                    {typeLabels[fieldType]}
                  </div>
                ) : (
                  <div>
                    <label className={label} htmlFor="id_field_type">
                      {t("Field Type")}
                    </label>
                    <select
                      name="field_type"
                      id="id_field_type"
                      value={fieldType}
                      onChange={(event) => changeType(event.target.value as FieldType)}
                      className="w-full px-3 py-2 text-base sm:text-sm rounded-lg border border-border aria-invalid:border-danger bg-bg-secondary text-foreground"
                      {...invalid("field_type")}
                    >
                      {(Object.keys(typeLabels) as FieldType[]).map((value) => (
                        <option key={value} value={value}>
                          {typeLabels[value]}
                        </option>
                      ))}
                    </select>
                    <FieldError id="id_field_type" message={errors.field_type} />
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
                    <Check name="is_multiple" checked={field.isMultiple}>
                      {t("Allow multiple selections")}
                    </Check>
                    <Check name="allow_custom" checked={field.allowCustom}>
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
                <div>
                  <label className={label} htmlFor="id_icon">
                    {t("Icon")}
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      type="text"
                      name="icon"
                      id="id_icon"
                      value={icon}
                      onChange={(event) => setIcon(event.target.value)}
                      className={input}
                      placeholder={t("e.g., puzzle-piece, star")}
                      {...invalid("icon")}
                    />
                    <span id="icon-preview" className="flex-shrink-0 text-foreground-secondary">
                      {FIELD_ICONS[icon.trim()] !== undefined && (
                        <Icon icon={FIELD_ICONS[icon.trim()]} className="w-5 h-5" />
                      )}
                    </span>
                  </div>
                  <p className={hint}>{t("Heroicon name to display next to the field.")}</p>
                  <FieldError id="id_icon" message={errors.icon} />
                </div>
                <Check name="is_public" checked={field.isPublic}>
                  {t("Show on public session card")}
                </Check>
              </div>
            </div>
          </div>
          <div className="card p-6 mt-6">
            <h3 className="text-lg font-semibold text-foreground mb-1">{t("Categories")}</h3>
            <p className="text-sm text-foreground-muted mb-6">
              {t("Select which categories should include this field.")}
            </p>
            {categories.length > 0 ? (
              <div className="space-y-3">
                {categories.map((category) => (
                  <div key={category.id} className="flex items-center justify-between">
                    <label
                      htmlFor={`id_category_${category.id}`}
                      className="text-sm font-medium text-foreground-secondary"
                    >
                      {category.name}
                    </label>
                    <select
                      name={`category_${category.id}`}
                      id={`id_category_${category.id}`}
                      value={asked[category.id] ?? "none"}
                      onChange={(event) =>
                        setAsked((current) => ({
                          ...current,
                          [category.id]: event.target.value as Requirement,
                        }))
                      }
                      className="border border-border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
                    >
                      <option value="none">{t("Not included")}</option>
                      <option value="required" hidden={isCheckbox} disabled={isCheckbox}>
                        {t("Required")}
                      </option>
                      <option value="optional">{t("Optional")}</option>
                    </select>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-foreground-muted italic">
                {t("No categories have been created yet.")}
              </p>
            )}
          </div>
        </form>
      </div>
    </PanelLayout>
  );
}
