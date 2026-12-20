import type { ReactNode } from "react";

import { FIELD_ICONS } from "../components/field-icons";
import { Icon } from "../components/Icon";
import { lockClosedMini } from "../components/icons";
import { WriteInChips } from "../components/WriteInChips";
import { useT } from "../i18n";
import { Checkbox } from "./Checkbox";
import { Input, INPUT_LOOK } from "./Input";
import { Label, Legend, RequiredMark } from "./Label";
import { Select } from "./Select";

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

/** Django's `components/icon-eye.html`. */
export function EyeIcon({ className = "w-3 h-3" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path d="M10 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" />
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M.664 10.59a1.651 1.651 0 010-1.186A10.004 10.004 0 0110 3c4.257 0 7.893 2.66 9.336 6.41.147.381.146.804 0 1.186A10.004 10.004 0 0110 17c-4.257 0-7.893-2.66-9.336-6.41zM14 10a4 4 0 11-8 0 4 4 0 018 0z"
      />
    </svg>
  );
}

/** Django's `components/visibility-icon.html`: an eye for public answers, a lock for the rest. */
export function VisibilityIcon({ isPublic }: { isPublic: boolean }) {
  const { t } = useT();
  return isPublic ? (
    <span className="ml-1 inline-flex align-middle text-success" title={t("Shown publicly")}>
      <EyeIcon />
      <span className="sr-only">{t("public")}</span>
    </span>
  ) : (
    <span
      className="ml-1 inline-flex align-middle text-foreground-muted"
      title={t("Visible to organizers only")}
    >
      <Icon icon={lockClosedMini} className="w-3 h-3" />
      <span className="sr-only">{t("organizers only")}</span>
    </span>
  );
}

/** Django's `components/dynamic-field-label.html`: icon, name, required mark, badge, question. */
function FieldLabel({ field, badge }: { field: DynamicFieldData; badge: boolean }) {
  const icon = field.icon ? FIELD_ICONS[field.icon] : undefined;
  return (
    <>
      <span>
        {icon && (
          <Icon
            icon={icon}
            className="inline size-[1.4cap] mr-1 align-[calc(-0.2cap_-_1px)] text-foreground-muted"
          />
        )}
        {field.name || field.question}
        {field.isRequired && (
          <>
            {" "}
            <RequiredMark />
          </>
        )}
        {badge && field.isPublic !== undefined && <VisibilityIcon isPublic={field.isPublic} />}
      </span>
      {field.name && field.name !== field.question && (
        <span className="font-normal text-foreground-muted">{field.question}</span>
      )}
    </>
  );
}

const LABEL =
  "flex flex-wrap items-baseline justify-between gap-x-4 w-full text-sm font-medium text-foreground-secondary first-letter:uppercase";

const described = (...ids: (string | false)[]) => ids.filter(Boolean).join(" ") || undefined;

function Errors({ id, errors }: { id: string; errors: string[] }) {
  if (errors.length === 0) return null;
  return (
    <div id={id}>
      {errors.map((error) => (
        <p key={error} className="text-sm text-danger">
          {error}
        </p>
      ))}
    </div>
  );
}

/**
 * Django's `{% dynamic_field %}` (`components/dynamic-field.html`): one organizer-defined field,
 * switched on its type, with its write-in, help text and errors. Every page that asks one goes
 * through here, so a change to one shape reaches all of them.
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
  const hasHelp = Boolean(field.helpHtml || field.helpText);
  const helpId = hasHelp && `${inputId}_help`;
  const invalid = field.errors.length > 0;
  const errorId = invalid && `${inputId}_error`;
  const customErrorId = customErrors.length > 0 && `${customId}_error`;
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
      <fieldset aria-describedby={described(helpId, errorId)}>
        <Legend bare className={LABEL}>
          {label}
        </Legend>
        <div className="mt-2 space-y-1" aria-invalid={invalid || undefined}>
          {field.options.map((option, index) => (
            <label key={option.value} className="flex items-center cursor-pointer">
              <Checkbox
                bare
                id={`${inputId}_${index}`}
                name={listNames ? `${field.key}[]` : field.key}
                data-multi=""
                value={option.value}
                defaultChecked={selected.includes(option.value)}
                className={`w-4 h-4 rounded border ${invalid ? "border-danger" : "border-border"} accent-primary focus:ring-1 focus:ring-offset-0`}
              />
              <span className="ml-2 text-sm text-foreground">{option.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  } else if (field.fieldType === "checkbox") {
    main = (
      <label className="inline-flex items-center cursor-pointer">
        <Checkbox
          id={inputId}
          name={field.key}
          value="true"
          defaultChecked={field.value === true}
          aria-describedby={described(helpId, errorId)}
        />
        <span className="ml-2 text-sm text-foreground first-letter:uppercase">{label}</span>
      </label>
    );
  } else {
    const control =
      field.fieldType === "select" ? (
        <Select
          id={inputId}
          name={field.key}
          defaultValue={selected[0] ?? ""}
          required={field.controlRequired || undefined}
          aria-invalid={invalid || undefined}
          aria-describedby={described(helpId, errorId)}
          options={[{ value: "", label: "—" }, ...field.options]}
        />
      ) : (
        <Input
          id={inputId}
          name={field.key}
          defaultValue={selected[0] ?? ""}
          maxLength={limit}
          required={field.controlRequired || undefined}
          aria-invalid={invalid || undefined}
          aria-describedby={described(helpId, errorId)}
        />
      );
    main = (
      <>
        <Label bare htmlFor={inputId} className={LABEL}>
          {label}
        </Label>
        {control}
      </>
    );
  }
  const customLabel = t("Custom value for: %(question)s", {
    question: field.question || field.name,
  });
  return (
    <div className="flex flex-col gap-y-1 mb-4">
      {main}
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
              describedBy: described(helpId),
              className: INPUT_LOOK,
            }}
          />
        ) : (
          <>
            <Input
              id={customId}
              name={`${field.key}_custom`}
              defaultValue={field.customValue}
              placeholder={t("Or type a custom value")}
              maxLength={limit}
              aria-label={customLabel}
              aria-invalid={customErrors.length > 0 || undefined}
              aria-describedby={described(helpId, customErrorId)}
            />
            {customErrorId && <Errors id={customErrorId} errors={customErrors} />}
          </>
        ))}
      {field.helpHtml ? (
        <div
          id={`${inputId}_help`}
          className="text-xs text-foreground-muted"
          dangerouslySetInnerHTML={{ __html: field.helpHtml }}
        />
      ) : (
        field.helpText && (
          <div id={`${inputId}_help`} className="text-xs text-foreground-muted">
            {field.helpText}
          </div>
        )
      )}
      {errorId && <Errors id={errorId} errors={field.errors} />}
    </div>
  );
}
