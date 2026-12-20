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
import { Button } from "../../tessera/Button";
import { Checkbox } from "../../tessera/Checkbox";
import { FieldError, FieldScope } from "../../tessera/Field";
import { Input } from "../../tessera/Input";
import { Label } from "../../tessera/Label";
import { Select } from "../../tessera/Select";
import { Textarea } from "../../tessera/Textarea";

const input =
  "w-full border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary aria-invalid:border-danger border-border";
const label = "block text-sm font-medium text-foreground-secondary mb-1";
const hint = "mt-1 text-sm text-foreground-muted";
const box = "rounded border-border text-primary focus:ring-primary";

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
  const title = editing ? t("Edit Session Field") : t("New Session Field");
  const actions = (
    <div className="flex items-center space-x-3">
      <Button href={`${base}/`} variant="secondary">
        {t("Cancel")}
      </Button>
      <Button form="session-field-form" icon={editing ? checkOutline : plusOutline} disabled={busy}>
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
                <FieldScope name="name" error={errors.name}>
                  <div>
                    <Label bare className={label}>
                      {tc("place", "Name")}
                    </Label>
                    <Input
                      bare
                      defaultValue={field.name}
                      className={input}
                      placeholder={t("e.g., RPG System, Genre, Difficulty")}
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
                      placeholder={t("e.g., What RPG system will you use?")}
                    />
                    <p className={hint}>
                      {t("Full question text shown as the form label in the proposal wizard.")}
                    </p>
                    <FieldError bare className={errorClass} />
                  </div>
                </FieldScope>
                {editing ? (
                  <div>
                    <span className={label}>{t("Field Type")}</span>
                    {typeLabels[fieldType]}
                  </div>
                ) : (
                  <FieldScope name="field_type" error={errors.field_type}>
                    <div>
                      <Label bare className={label}>
                        {t("Field Type")}
                      </Label>
                      <Select
                        value={fieldType}
                        onChange={(event) => changeType(event.target.value as FieldType)}
                        options={(Object.keys(typeLabels) as FieldType[]).map((value) => ({
                          value,
                          label: typeLabels[value],
                        }))}
                      />
                      <FieldError bare className={errorClass} />
                    </div>
                  </FieldScope>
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
                    <Check name="is_multiple" checked={field.isMultiple}>
                      {t("Allow multiple selections")}
                    </Check>
                    <Check name="allow_custom" checked={field.allowCustom}>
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
                <FieldScope name="icon" error={errors.icon}>
                  <div>
                    <Label bare className={label}>
                      {t("Icon")}
                    </Label>
                    <div className="flex items-center gap-3">
                      <Input
                        bare
                        value={icon}
                        onChange={(event) => setIcon(event.target.value)}
                        className={input}
                        placeholder={t("e.g., puzzle-piece, star")}
                      />
                      <span id="icon-preview" className="flex-shrink-0 text-foreground-secondary">
                        {FIELD_ICONS[icon.trim()] !== undefined && (
                          <Icon icon={FIELD_ICONS[icon.trim()]} className="w-5 h-5" />
                        )}
                      </span>
                    </div>
                    <p className={hint}>{t("Heroicon name to display next to the field.")}</p>
                    <FieldError bare className={errorClass} />
                  </div>
                </FieldScope>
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
                    <Select
                      bare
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
                    </Select>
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
