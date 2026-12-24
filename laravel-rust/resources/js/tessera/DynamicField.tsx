import { type ReactNode, useContext } from "react";

import { FIELD_ICONS } from "../components/field-icons";
import { Icon } from "../components/Icon";
import { WriteInChips } from "../components/WriteInChips";
import { useT } from "../i18n";
import { Checkbox } from "./Checkbox";
import { FieldError, FieldScope } from "./Field";
import { FieldContext, helpId, useDescribedBy } from "./field-context";
import { Input, INPUT_LOOK } from "./Input";
import { Label, Legend, RequiredMark } from "./Label";
import { ChoiceList, ChoiceOption } from "./Radio";
import { Select } from "./Select";
import { VisibilityIcon } from "./Visibility";

/** Django's `OrganizerFieldDTO` with its `FieldAnswer`: one organizer-defined field, answered. */
export type DynamicFieldData = {
  /** Django's `<name_prefix>_<slug>`: the control's name; its id is `id_<key>`. */
  key: string;
  name: string;
  question: string;
  fieldType: string;
  isMultiple: boolean;
  offersCustom: boolean;
  maxLength: number;
  options: { value: string; label: string }[];
  value: string | string[] | boolean;
  customValue: string;
  errors: string[];
  customErrors?: string[];
  isRequired?: boolean;
  /** Django's `control_required`: false where a write-in can stand in for the choice. */
  controlRequired?: boolean;
  /** Who reads the answer; the badge shows only where it is known. */
  isPublic?: boolean;
  icon?: string;
  /** The help text, already rendered from Markdown. */
  helpHtml?: string;
  helpText?: string;
};

/** Django's `components/dynamic-field-label.html`: icon, name, required mark, badge, question. */
/**
 * Django's `dynamic-field-label.html`: the field's name, then its question when that differs.
 * `questionOnly` is its checkbox include, which passes no name, so only the question shows.
 */
function FieldLabel({
  field,
  badge,
  questionOnly = false,
}: {
  field: DynamicFieldData;
  badge: boolean;
  questionOnly?: boolean;
}) {
  const icon = field.icon ? FIELD_ICONS[field.icon] : undefined;
  const name = questionOnly ? "" : field.name;
  return (
    <>
      <span>
        {icon && (
          <Icon
            icon={icon}
            className="inline size-[1.4cap] mr-1 align-[calc(-0.2cap_-_1px)] text-foreground-muted"
          />
        )}
        {name || field.question}
        {field.isRequired && (
          <>
            {" "}
            <RequiredMark />
          </>
        )}
        {badge && field.isPublic !== undefined && <VisibilityIcon isPublic={field.isPublic} />}
      </span>
      {name && name !== field.question && (
        <span className="font-normal text-foreground-muted">{field.question}</span>
      )}
    </>
  );
}

const LABEL =
  "flex flex-wrap items-baseline justify-between gap-x-4 w-full text-sm font-medium text-foreground-secondary first-letter:uppercase";

/** Django's help under the field: Markdown rendered to HTML, so a `<div>`, not `HelpText`'s `<p>`. */
function DynamicHelp({ field }: { field: DynamicFieldData }) {
  const scope = useContext(FieldContext);
  const id = scope ? helpId(scope.id) : undefined;
  if (field.helpHtml) {
    return (
      <div
        id={id}
        className="text-xs text-foreground-muted"
        dangerouslySetInnerHTML={{ __html: field.helpHtml }}
      />
    );
  }
  return field.helpText ? (
    <div id={id} className="text-xs text-foreground-muted">
      {field.helpText}
    </div>
  ) : null;
}

/** The checkbox group's `<fieldset>`, described by the field's help text and error. */
function ChoiceGroup({ legend, children }: { legend: ReactNode; children: ReactNode }) {
  return (
    <fieldset aria-describedby={useDescribedBy()}>
      <Legend bare className={LABEL}>
        {legend}
      </Legend>
      {children}
    </fieldset>
  );
}

/**
 * Django's `{% dynamic_field %}` (`components/dynamic-field.html`): one organizer-defined field,
 * switched on its type, with its write-in, help text and errors. Every page that asks one goes
 * through here, so a change to one shape reaches all of them. The field and its write-in are each
 * a `FieldScope`, so ids and descriptions come from one place.
 *
 * `listNames` names a checkbox group `<key>[]`, as this server's form parser reads a list;
 * without it the boxes share `<key>` and carry `data-multi`, for a form that renames them on
 * submit.
 */
export function DynamicField({
  field,
  badge = true,
  listNames = true,
}: {
  field: DynamicFieldData;
  /** Django's `visibility_badge`: off where the box around the field already says who sees it. */
  badge?: boolean;
  listNames?: boolean;
}) {
  const translate = useT();
  const { t } = translate;
  const inputId = `id_${field.key}`;
  const customId = `${inputId}_custom`;
  const customErrors = field.customErrors ?? [];
  const help = field.helpHtml || field.helpText || undefined;
  const invalid = field.errors.length > 0;
  const selected = Array.isArray(field.value)
    ? field.value
    : typeof field.value === "string" && field.value !== ""
      ? [field.value]
      : [];
  const limit = field.maxLength > 0 ? field.maxLength : undefined;
  const label = <FieldLabel field={field} badge={badge} />;
  let main: ReactNode;
  if (field.fieldType === "select" && field.isMultiple) {
    main = (
      <ChoiceGroup legend={label}>
        <ChoiceList invalid={invalid}>
          {field.options.map((option, index) => (
            <ChoiceOption
              key={option.value}
              type="checkbox"
              id={`${inputId}_${index}`}
              name={listNames ? `${field.key}[]` : field.key}
              data-multi=""
              value={option.value}
              defaultChecked={selected.includes(option.value)}
              invalid={invalid}
            >
              {option.label}
            </ChoiceOption>
          ))}
        </ChoiceList>
      </ChoiceGroup>
    );
  } else if (field.fieldType === "checkbox") {
    main = (
      <label className="inline-flex items-center cursor-pointer">
        <Checkbox value="true" defaultChecked={field.value === true} />
        <span className="ml-2 text-sm text-foreground first-letter:uppercase">
          <FieldLabel field={field} badge={badge} questionOnly />
        </span>
      </label>
    );
  } else {
    main = (
      <>
        <Label bare className={LABEL}>
          {label}
        </Label>
        {field.fieldType === "select" ? (
          <Select
            defaultValue={selected[0] ?? ""}
            options={[{ value: "", label: "—" }, ...field.options]}
          />
        ) : (
          <Input defaultValue={selected[0] ?? ""} maxLength={limit} />
        )}
      </>
    );
  }
  const customLabel = t("Custom value for: %(question)s", {
    question: field.question || field.name,
  });
  const helpOnly = help === undefined ? undefined : helpId(inputId);
  return (
    <div className="flex flex-col gap-y-1 mb-4">
      <FieldScope
        name={field.key}
        id={inputId}
        required={field.fieldType !== "checkbox" && field.controlRequired === true}
        help={help}
        error={field.errors}
      >
        {main}
      </FieldScope>
      {field.offersCustom &&
        (field.isMultiple ? (
          <WriteInChips
            t={translate}
            field={{
              key: field.key,
              value: field.customValue,
              maxLength: field.maxLength,
              label: customLabel,
              errors: customErrors,
              describedBy: helpOnly,
              className: INPUT_LOOK,
            }}
          />
        ) : (
          <FieldScope name={`${field.key}_custom`} id={customId} error={customErrors}>
            <Input
              defaultValue={field.customValue}
              placeholder={t("Or type a custom value")}
              maxLength={limit}
              aria-label={customLabel}
              aria-describedby={helpOnly}
            />
            <FieldError look="dynamic" />
          </FieldScope>
        ))}
      <FieldScope name={field.key} id={inputId} help={help} error={field.errors}>
        <DynamicHelp field={field} />
        <FieldError look="dynamic" />
      </FieldScope>
    </div>
  );
}
