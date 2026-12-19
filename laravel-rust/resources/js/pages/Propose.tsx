import { router } from "@inertiajs/react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { CoverDesignerLink } from "../components/CoverDesignerLink";
import { FIELD_ICONS } from "../components/field-icons";
import { Icon, type IconData } from "../components/Icon";
import {
  checkMini,
  chevronDownMini,
  clockMini,
  documentDuplicateMini,
  lockClosedMini,
  usersMini,
} from "../components/icons";
import { MarkdownTextarea } from "../components/MarkdownTextarea";
import { translator, type Translate } from "../i18n";
import { Shell, type ShellProps, HEADER_TITLE } from "../layouts/Shell";
import { readControls, writeControls, type CopyValues } from "../propose-copy";
import { Dropzone } from "../tessera/FileInput";

type Step = "category" | "personal" | "days" | "details" | "review";

type FieldValue = string | string[] | boolean;

/** Django's `field_descriptors`: one organizer-defined field with its answer and errors. */
type Field = {
  key: string;
  name: string;
  question: string;
  fieldType: string;
  isMultiple: boolean;
  offersCustom: boolean;
  controlRequired: boolean;
  isRequired: boolean;
  isPublic: boolean;
  icon: string;
  helpHtml: string;
  maxLength: number;
  options: { value: string; label: string }[];
  value: FieldValue;
  customValue: string;
  errors: string[];
  customErrors: string[];
};

type Days = { label: string; parts: { value: string; label: string; selected: boolean }[] }[];

type CategoryData = {
  categories: { id: number; name: string; description: string }[];
  selected: number | null;
  error: string | null;
};
type PersonalData = { contactEmail: string; contactError: string | null; fields: Field[] };
type DaysData = { days: Days; offersSlots: boolean; error: string | null };
type Builtin =
  | "title"
  | "description"
  | "participants_limit"
  | "min_age"
  | "facilitator_name"
  | "duration";
type DetailsData = {
  values: Record<Builtin, string>;
  errors: Record<Builtin, string[]>;
  seats: { placeholder: string; required: boolean };
  durations: { value: string; label: string }[];
  publicFields: Field[];
  privateFields: Field[];
  tracks: { id: number; name: string; checked: boolean }[];
  trackError: string | null;
  cover: { url: string | null; name: string; error: string | null };
  reusable: { id: number; title: string; eventName: string; values: CopyValues }[];
};
type Shown = { name: string; value: string; isPublic: boolean; icon: string };
type ReviewData = {
  categoryName: string;
  facilitatorName: string;
  title: string;
  descriptionHtml: string;
  participantsLimit: string;
  minAge: string;
  duration: string;
  contactEmail: string;
  publicSessionFields: Shown[];
  privateSessionFields: Shown[];
  publicPersonalFields: Shown[];
  privatePersonalFields: Shown[];
  availability: Days;
};

type Props = {
  shell: ShellProps;
  event: { name: string; slug: string };
  descriptionHtml: string;
  steps: Step[];
  step: Step;
  data: CategoryData | PersonalData | DaysData | DetailsData | ReviewData;
  loginUrl: string | null;
};

const control =
  "w-full px-4 py-2 text-sm rounded-lg border bg-bg-secondary text-foreground placeholder:text-foreground-muted focus:outline-none focus:ring-2 focus:ring-primary";
const border = (invalid: boolean) => (invalid ? "border-danger" : "border-border");
const inplace =
  "rounded-md border border-dashed border-border bg-transparent px-2 py-1 text-foreground placeholder:text-foreground-muted hover:border-foreground-muted focus:outline-none focus:ring-2 focus:ring-primary aria-invalid:border-danger";
const COVER_ACCEPT = "image/jpeg,image/png,image/webp,image/avif";
// Django's `inplace_look(shape="textarea")`: a control dressed as the text it writes.
const INPLACE_TEXTAREA =
  "[font:inherit] [color:inherit] [letter-spacing:inherit] bg-transparent border-0 rounded-md px-1.5 py-0.5 -mx-1.5 -my-0.5 max-sm:text-base transition-[background-color,box-shadow] duration-150 hover:duration-0 hover:bg-foreground/5 focus:outline-none focus:ring-2 focus:ring-primary/40 placeholder:text-foreground-muted not-focus:outline-1 not-focus:outline-warm-400 dark:not-focus:outline-neutral-600 aria-invalid:outline-danger not-focus:outline-dashed block w-[calc(100%+0.75rem)] [@supports(field-sizing:content)]:resize-none field-sizing-content placeholder-shown:min-h-[3lh]";
const sectionHeading = "text-sm font-medium text-foreground-muted mb-2";
const card = "border border-border rounded-2xl p-5";

const describedBy = (...ids: string[]) => ids.filter(Boolean).join(" ") || undefined;

// HACK: Django names every box of a checkbox group alike; the form parser here keeps only the
// last of a repeated name, so a group posts as `name[]`. Every wizard form with a multi-select
// field needs it, the personal step as much as the details step.
function postGroupsAsLists(form: HTMLFormElement) {
  for (const box of form.querySelectorAll<HTMLInputElement>("input[data-multi]")) {
    if (!box.name.endsWith("[]")) box.name = `${box.name}[]`;
  }
}
function stepLabel(t: Translate, step: Step) {
  switch (step) {
    case "category":
      return t.t("Category");
    case "personal":
      return t.t("Your info");
    case "days":
      return t.t("When");
    case "details":
      return t.tc("wizard step", "Session");
    default:
      return t.t("Review");
  }
}

/** Django's `_stepper.html`: numbered dots joined by a line, the current one ringed. */
function Stepper({ t, steps, current }: { t: Translate; steps: Step[]; current: Step }) {
  const at = steps.indexOf(current);
  return (
    <nav aria-label={t.t("Proposal progress")} className="mb-6">
      <ol className="grid w-fit max-w-full mx-auto grid-flow-col auto-cols-[minmax(0,1fr)]">
        {steps.map((step, index) => {
          const done = index < at;
          const isCurrent = index === at;
          return (
            <li
              key={step}
              className="flex flex-col items-center relative px-2"
              aria-current={isCurrent ? "step" : undefined}
            >
              {index > 0 && (
                <span
                  aria-hidden="true"
                  className={`absolute top-4 h-0.5 -translate-y-1/2 left-[calc(-50%+1.25rem)] right-[calc(50%+1.25rem)] ${done || isCurrent ? "bg-primary" : "bg-border"}`}
                />
              )}
              <span
                className={`relative z-10 flex items-center justify-center w-8 h-8 rounded-full border-2 text-xs font-semibold ${done || isCurrent ? "bg-primary border-primary text-white" : "bg-bg-secondary border-border text-foreground-muted"} ${isCurrent ? "ring-4 ring-primary/20" : ""}`}
              >
                {done ? "✓" : index + 1}
              </span>
              <span
                className={`mt-2 text-center text-xs sm:text-sm leading-tight ${isCurrent ? "text-foreground font-medium" : done ? "text-foreground" : "text-foreground-muted"}`}
              >
                {stepLabel(t, step)}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function EyeIcon({ className }: { className: string }) {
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

/** Django's `visibility-icon.html`: an eye for public answers, a lock for the rest. */
function Visibility({ t, isPublic }: { t: Translate; isPublic: boolean }) {
  return isPublic ? (
    <span className="ml-1 inline-flex align-middle text-success" title={t.t("Shown publicly")}>
      <EyeIcon className="w-3 h-3" />
      <span className="sr-only">{t.t("public")}</span>
    </span>
  ) : (
    <span
      className="ml-1 inline-flex align-middle text-foreground-muted"
      title={t.t("Visible to organizers only")}
    >
      <Icon icon={lockClosedMini} className="w-3 h-3" />
      <span className="sr-only">{t.t("organizers only")}</span>
    </span>
  );
}

/** Django's `visibility-header.html`: who reads the answers below it. */
function VisibilityHeader({
  t,
  isPublic,
  first,
}: {
  t: Translate;
  isPublic: boolean;
  first?: boolean;
}) {
  return (
    <div
      className={`flex items-center gap-2 text-xs font-medium mb-2 ${first ? "" : "mt-4"} ${isPublic ? "text-success-text" : "text-foreground-muted"}`}
    >
      {isPublic ? (
        <EyeIcon className="w-3.5 h-3.5" />
      ) : (
        <Icon icon={lockClosedMini} className="w-3.5 h-3.5" />
      )}
      {isPublic ? t.t("Public information") : t.t("For organizers")}
    </div>
  );
}

/** Django's `dynamic-field-label.html`: icon, name, required marker, badge, then the question. */
function FieldLabel({ t, field, badge }: { t: Translate; field: Field; badge: boolean }) {
  const icon = FIELD_ICONS[field.icon];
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
            <span className="text-danger" aria-hidden="true">
              *
            </span>
            <span className="sr-only">({t.t("required")})</span>
          </>
        )}
        {badge && <Visibility t={t} isPublic={field.isPublic} />}
      </span>
      {field.name && field.name !== field.question && (
        <span className="font-normal text-foreground-muted">{field.question}</span>
      )}
    </>
  );
}

const escape = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const attributes = (pairs: Record<string, string | number | undefined>) =>
  Object.entries(pairs)
    .filter((pair): pair is [string, string | number] => pair[1] !== undefined)
    .map(([name, value]) => ` ${name}="${escape(String(value))}"`)
    .join("");

/** A multi-value write-in as Django renders it, with the hint chips mode swaps in. */
function chipsHtml(t: Translate, field: Field, helpId: string): string {
  const customId = `id_${field.key}_custom`;
  const errorId = field.customErrors.length > 0 ? `${customId}_error` : "";
  const input = `<input${attributes({
    type: "text",
    id: customId,
    name: `${field.key}_custom`,
    value: field.customValue,
    placeholder: t.t("Or type a custom value"),
    maxlength: field.maxLength > 0 ? field.maxLength : undefined,
    "aria-label": t.t("Custom value for: %(question)s", { question: field.question }),
    "aria-invalid": errorId ? "true" : undefined,
    "aria-describedby": describedBy(helpId, errorId),
    "data-write-in-chips": "",
    "data-chips-remove-label": t.t("Remove"),
    "data-chips-limit-error": t.t("This value is too long to add here."),
    class: `${control} ${border(Boolean(errorId))}`,
  })}>`;
  const errors = errorId
    ? `<div id="${errorId}">${field.customErrors.map((error) => `<p class="text-sm text-danger">${escape(error)}</p>`).join("")}</div>`
    : "";
  const hint = `<span class="text-xs text-foreground-muted"${attributes({
    "data-chips-hint": t.t("Type a value and press Enter to add it."),
  })}>${escape(t.t("semicolon separated"))}</span>`;
  return input + errors + hint;
}

const labelClass =
  "flex flex-wrap items-baseline justify-between gap-x-4 w-full text-sm font-medium text-foreground-secondary first-letter:uppercase";

/** Django's `dynamic-field.html`, the one renderer for every organizer-defined field. */
function DynamicField({ t, field, badge = true }: { t: Translate; field: Field; badge?: boolean }) {
  const inputId = `id_${field.key}`;
  const customId = `${inputId}_custom`;
  const helpId = field.helpHtml ? `${inputId}_help` : "";
  const errorId = field.errors.length > 0 ? `${inputId}_error` : "";
  const customErrorId = field.customErrors.length > 0 ? `${customId}_error` : "";
  const invalid = field.errors.length > 0;
  const selected = Array.isArray(field.value)
    ? field.value
    : typeof field.value === "string" && field.value !== ""
      ? [field.value]
      : [];
  const limit = field.maxLength > 0 ? field.maxLength : undefined;
  let main: ReactNode;
  if (field.fieldType === "select" && field.isMultiple) {
    main = (
      <fieldset aria-describedby={describedBy(helpId, errorId)}>
        <legend className={labelClass}>
          <FieldLabel t={t} field={field} badge={badge} />
        </legend>
        <div className="mt-2 space-y-1" aria-invalid={invalid || undefined}>
          {field.options.map((option, index) => (
            <label key={option.value} className="flex items-center cursor-pointer">
              <input
                type="checkbox"
                id={`${inputId}_${index}`}
                name={field.key}
                data-multi=""
                value={option.value}
                defaultChecked={selected.includes(option.value)}
                className={`w-4 h-4 rounded border ${border(invalid)} accent-primary`}
              />
              <span className="ml-2 text-sm text-foreground">{option.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  } else if (field.fieldType === "select") {
    main = (
      <>
        <label htmlFor={inputId} className={labelClass}>
          <FieldLabel t={t} field={field} badge={badge} />
        </label>
        <select
          id={inputId}
          name={field.key}
          defaultValue={selected[0] ?? ""}
          required={field.controlRequired}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy(helpId, errorId)}
          className={`${control} ${border(invalid)}`}
        >
          <option value="">—</option>
          {field.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </>
    );
  } else if (field.fieldType === "checkbox") {
    main = (
      <label className="inline-flex items-center cursor-pointer">
        <input
          type="checkbox"
          id={inputId}
          name={field.key}
          value="true"
          defaultChecked={field.value === true}
          aria-describedby={describedBy(helpId, errorId)}
          className="w-4 h-4 rounded border border-border accent-primary"
        />
        <span className="ml-2 text-sm text-foreground first-letter:uppercase">
          <FieldLabel t={t} field={field} badge={badge} />
        </span>
      </label>
    );
  } else {
    main = (
      <>
        <label htmlFor={inputId} className={labelClass}>
          <FieldLabel t={t} field={field} badge={badge} />
        </label>
        <input
          type="text"
          id={inputId}
          name={field.key}
          defaultValue={selected[0] ?? ""}
          maxLength={limit}
          required={field.controlRequired}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy(helpId, errorId)}
          className={`${control} ${border(invalid)}`}
        />
      </>
    );
  }
  const customInvalid = field.customErrors.length > 0;
  return (
    <div className="flex flex-col gap-y-1 mb-4">
      {main}
      {field.offersCustom &&
        (field.isMultiple ? (
          // write-in-chips.ts rebuilds this input around its chips. React would put the moved
          // input's `name` back on a re-render, so the markup is handed over as HTML it never diffs.
          <div
            className="contents"
            dangerouslySetInnerHTML={{ __html: chipsHtml(t, field, helpId) }}
          />
        ) : (
          <>
            <input
              type="text"
              id={customId}
              name={`${field.key}_custom`}
              defaultValue={field.customValue}
              placeholder={t.t("Or type a custom value")}
              maxLength={limit}
              aria-label={t.t("Custom value for: %(question)s", { question: field.question })}
              aria-invalid={customInvalid || undefined}
              aria-describedby={describedBy(helpId, customErrorId)}
              className={`${control} ${border(customInvalid)}`}
            />
            {customInvalid && (
              <div id={customErrorId}>
                {field.customErrors.map((error) => (
                  <p key={error} className="text-sm text-danger">
                    {error}
                  </p>
                ))}
              </div>
            )}
          </>
        ))}
      {field.helpHtml && (
        <div
          id={helpId}
          className="text-xs text-foreground-muted"
          dangerouslySetInnerHTML={{ __html: field.helpHtml }}
        />
      )}
      {invalid && (
        <div id={errorId}>
          {field.errors.map((error) => (
            <p key={error} className="text-sm text-danger">
              {error}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** Django's `_nav.html`: Continue submits the step; Back posts it back without saving. */
function Nav({ t, isFirst, submit }: { t: Translate; isFirst: boolean; submit?: string }) {
  return (
    <div
      className={
        isFirst ? "flex justify-end pt-6" : "flex flex-col sm:grid sm:grid-cols-2 gap-3 pt-6"
      }
    >
      <button type="submit" className="btn btn-primary">
        {submit ?? `${t.t("Continue")} →`}
      </button>
      {!isFirst && (
        <button
          type="submit"
          name="back"
          value="1"
          formNoValidate
          className="btn btn-secondary sm:order-first"
        >
          ← {t.t("Back")}
        </button>
      )}
    </div>
  );
}

function Errors({ id, errors }: { id: string; errors: string[] }) {
  return errors.length > 0 ? (
    <div id={id}>
      {errors.map((error) => (
        <p key={error} className="text-sm text-danger mt-1">
          {error}
        </p>
      ))}
    </div>
  ) : null;
}

/** Django's `_copy_from.html`: fill the step from an earlier session, and undo it. */
function CopyFrom({ t, data }: { t: Translate; data: DetailsData }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const snapshot = useRef<CopyValues | null>(null);
  const form = () => document.getElementById("propose-details-form");
  const pick = (values: CopyValues) => {
    const target = form();
    if (!(target instanceof HTMLFormElement)) return;
    snapshot.current ??= readControls(target, Object.keys(values));
    writeControls(target, values);
    setOpen(false);
    setCopied(true);
  };
  const undo = () => {
    const target = form();
    if (target instanceof HTMLFormElement && snapshot.current)
      writeControls(target, snapshot.current);
    snapshot.current = null;
    setCopied(false);
  };
  return (
    <div className="relative flex flex-wrap items-center justify-end gap-x-3 gap-y-1 mb-2 text-sm">
      {copied && (
        <>
          <span className="inline-flex items-center gap-1 font-medium text-success-text">
            <Icon icon={checkMini} className="size-3.5" />
            <span className="max-sm:sr-only">{t.t("Copied")}</span>
          </span>
          <button
            type="button"
            className="font-medium text-primary underline underline-offset-3"
            onClick={undo}
          >
            {t.t("Undo")}
          </button>
        </>
      )}
      <button
        type="button"
        aria-expanded={open}
        aria-controls="propose-copy-menu"
        onClick={() => setOpen(!open)}
        className="inline-flex items-center gap-1 min-h-11 font-medium text-foreground-muted hover:text-foreground aria-expanded:text-foreground"
      >
        <Icon icon={documentDuplicateMini} className="size-4" />
        {t.t("Copy from an earlier session")}
        <Icon icon={chevronDownMini} className="size-4" />
      </button>
      <div
        id="propose-copy-menu"
        hidden={!open}
        className="absolute right-0 top-full z-20 mt-1 min-w-64 rounded-xl border border-border bg-bg-secondary py-1 shadow-lg"
      >
        {data.reusable.map((session) => (
          <button
            key={session.id}
            type="button"
            onClick={() => pick(session.values)}
            className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-bg-tertiary"
          >
            <span className="font-medium text-foreground">{session.title}</span>
            <span className="text-xs text-foreground-muted">{session.eventName}</span>
          </button>
        ))}
        <p className="max-w-72 px-3 pt-2 pb-1 border-t border-border text-xs text-foreground-muted whitespace-normal">
          {t.t(
            "Copies the title, description and answers. Time slots, tracks and the cover stay as they are.",
          )}
        </p>
      </div>
      <p className="sr-only" role="status">
        {copied ? t.t("Copied") : ""}
      </p>
    </div>
  );
}

/** The session step: the session as its modal will read, written in place. */
function DetailsStep({
  t,
  data,
  action,
  stepper,
  nav,
}: {
  t: Translate;
  data: DetailsData;
  action: string;
  stepper: ReactNode;
  nav: ReactNode;
}) {
  const { values, errors } = data;
  const [coverCleared, setCoverCleared] = useState(false);
  const sole = data.durations.length === 1 ? data.durations[0] : null;
  const invalid = (key: Builtin) => errors[key].length > 0 || undefined;
  const errorId = (key: Builtin) => (errors[key].length > 0 ? `id_${key}_error` : "");
  const fact = (label: ReactNode, body: ReactNode, icon?: IconData) => (
    <div className="flex flex-col items-start gap-1 text-sm text-foreground-secondary">
      {label}
      <span className="inline-flex items-center gap-1.5">
        {icon && <Icon icon={icon} className="size-4 text-foreground-muted" />}
        {body}
      </span>
    </div>
  );
  return (
    <form
      id="propose-details-form"
      method="post"
      action={action}
      encType="multipart/form-data"
      onSubmit={(event) => postGroupsAsLists(event.currentTarget)}
      className="bg-bg-secondary border border-border rounded-2xl shadow-lg text-foreground"
    >
      <h2 className="sr-only">{t.t("Session Details")}</h2>
      <div className="px-6 pt-6">{stepper}</div>
      <div className="px-6 py-4">
        <div data-session-info>
          <div className="grid md:grid-cols-2 md:items-start gap-x-6">
            <div className="min-w-0">
              <div className="mb-4 text-lg font-semibold text-foreground">
                <label htmlFor="id_title" className="sr-only">
                  {t.t("Title")}
                </label>
                <input
                  type="text"
                  id="id_title"
                  name="title"
                  maxLength={255}
                  required
                  defaultValue={values.title}
                  placeholder={t.t("Session title")}
                  aria-invalid={invalid("title")}
                  aria-describedby={describedBy(errorId("title"))}
                  className={`${inplace} w-full text-lg font-semibold`}
                />
                <Errors id={errorId("title")} errors={errors.title} />
              </div>
              <div className="flex items-center gap-3 mb-4 font-medium text-foreground">
                <label htmlFor="id_facilitator_name" className="sr-only">
                  {t.t("Presenter name")}
                </label>
                <input
                  type="text"
                  id="id_facilitator_name"
                  name="facilitator_name"
                  maxLength={255}
                  required
                  defaultValue={values.facilitator_name}
                  placeholder={t.t("Your name or nickname")}
                  aria-invalid={invalid("facilitator_name")}
                  aria-describedby={describedBy(errorId("facilitator_name"))}
                  className={`${inplace} [field-sizing:content] min-w-48 max-w-full`}
                />
                <Errors id={errorId("facilitator_name")} errors={errors.facilitator_name} />
              </div>
              <div className="grid grid-flow-col auto-cols-auto items-end justify-between sm:justify-start gap-x-4 sm:gap-x-6 w-full mb-4">
                {sole ? (
                  <>
                    <input type="hidden" name="duration" value={sole.value} />
                    {fact(
                      null,
                      <>
                        <span className="sr-only">{t.t("Duration")}:</span>
                        {sole.label}
                      </>,
                      clockMini,
                    )}
                  </>
                ) : (
                  data.durations.length > 1 &&
                  fact(
                    <label htmlFor="id_duration" className="text-xs">
                      {t.t("Duration")}
                    </label>,
                    <select
                      id="id_duration"
                      name="duration"
                      required
                      defaultValue={values.duration}
                      aria-invalid={invalid("duration")}
                      className={inplace}
                    >
                      <option value="">–</option>
                      {data.durations.map((duration) => (
                        <option key={duration.value} value={duration.value}>
                          {duration.label}
                        </option>
                      ))}
                    </select>,
                    clockMini,
                  )
                )}
                {fact(
                  <label htmlFor="id_participants_limit" className="text-xs">
                    {t.tc("session capacity", "Seats")}
                  </label>,
                  <input
                    type="text"
                    id="id_participants_limit"
                    name="participants_limit"
                    inputMode="numeric"
                    pattern={"\\s*\\d+(\\s*[\\-–—−]\\s*\\d+)?\\s*"}
                    title={t.t("A number of seats, or a range like 3–6.")}
                    placeholder={data.seats.placeholder}
                    required={data.seats.required}
                    defaultValue={values.participants_limit}
                    aria-invalid={invalid("participants_limit")}
                    aria-describedby={describedBy(errorId("participants_limit"))}
                    className={`${inplace} w-20 text-center`}
                  />,
                  usersMini,
                )}
                {fact(
                  <label htmlFor="id_min_age" className="text-xs">
                    {t.t("Minimum age")}
                  </label>,
                  <span className="inline-flex items-center">
                    <input
                      type="number"
                      id="id_min_age"
                      name="min_age"
                      min={0}
                      max={80}
                      defaultValue={values.min_age}
                      aria-invalid={invalid("min_age")}
                      aria-describedby={describedBy(errorId("min_age"))}
                      className={`${inplace} [field-sizing:content] min-w-[4ch] text-center [appearance:textfield]`}
                    />
                    <span aria-hidden="true">+</span>
                  </span>,
                )}
              </div>
              <Errors id={errorId("participants_limit")} errors={errors.participants_limit} />
              <Errors id={errorId("min_age")} errors={errors.min_age} />
              <Errors id={errorId("duration")} errors={errors.duration} />
            </div>
            <div className="mb-6 min-w-0">
              <Dropzone
                id="id_cover_image"
                name="cover_image"
                label={t.t("Cover image")}
                accept={COVER_ACCEPT}
                initialUrl={data.cover.url ?? ""}
                initialName={data.cover.name}
                error={data.cover.error ?? undefined}
                crop="card"
                onPick={(picked) => setCoverCleared(picked.clear)}
                t={t.t}
              />
              {coverCleared && <input type="hidden" name="cover_image-clear" value="on" />}
              <p id="id_cover_image_help" className="mt-1 text-xs text-foreground-muted">
                {t.t(
                  "1280×720 (16:9) works best. Cards and shared links show roughly the middle 60% of its height, so keep what matters inside the dashed frame. Max 8 MB. JPG, PNG, WebP, or AVIF.",
                )}{" "}
                <CoverDesignerLink inputId="id_cover_image" locale={t.locale} crop="card" t={t.t} />
              </p>
            </div>
          </div>
          <div className="mb-6">
            <h3
              className="text-sm font-semibold mb-2 text-foreground-secondary"
              data-morph="desc-label"
            >
              <label htmlFor="id_description">{t.t("About this session")}</label>
            </h3>
            <div className="text-sm leading-5 text-foreground">
              <MarkdownTextarea
                id="id_description"
                name="description"
                required
                defaultValue={values.description}
                placeholder={t.t(
                  "What awaits participants: what it is about, how it goes, what to expect.",
                )}
                invalid={invalid("description") === true}
                describedBy={describedBy(errorId("description"))}
                look={INPLACE_TEXTAREA}
                published
              />
            </div>
            <Errors id={errorId("description")} errors={errors.description} />
          </div>
          <div className="mb-6" data-session-fields>
            {data.publicFields.map((field) => (
              <DynamicField key={field.key} t={t} field={field} badge={false} />
            ))}
            {data.tracks.length > 0 && (
              <fieldset
                className="flex flex-col gap-y-1 mb-4"
                aria-describedby={data.trackError ? "propose-track-error" : undefined}
              >
                <legend className="text-sm font-medium text-foreground-secondary">
                  {t.t("Tracks")}{" "}
                  <span className="text-danger" aria-hidden="true">
                    *
                  </span>
                  <span className="sr-only">({t.t("required")})</span>
                </legend>
                <div className="mt-2 space-y-1">
                  {data.tracks.map((track) => (
                    <label key={track.id} className="flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        id={`id_track_${track.id}`}
                        name="track_pks[]"
                        value={track.id}
                        defaultChecked={track.checked}
                        className="w-4 h-4 rounded border border-border accent-primary"
                      />
                      <span className="ml-2 text-sm text-foreground">{track.name}</span>
                    </label>
                  ))}
                </div>
                {data.trackError && (
                  <p id="propose-track-error" className="text-sm text-danger">
                    {data.trackError}
                  </p>
                )}
              </fieldset>
            )}
          </div>
        </div>
      </div>
      {data.privateFields.length > 0 && (
        <section
          className="border-t border-border bg-proposal-surface dark:bg-neutral-950/25 px-6 py-4"
          aria-labelledby="propose-private-heading"
        >
          <h3
            id="propose-private-heading"
            className="flex items-center gap-1.5 text-sm font-semibold text-foreground-secondary"
          >
            <Icon icon={lockClosedMini} className="w-4 h-4" />
            {t.t("Visible to organizers only")}
          </h3>
          <p className="mb-4 text-sm text-foreground-muted">
            {t.t("Participants won't see this.")}
          </p>
          {data.privateFields.map((field) => (
            <DynamicField key={field.key} t={t} field={field} badge={false} />
          ))}
        </section>
      )}
      <div className="px-6 pb-6 border-t border-border">{nav}</div>
    </form>
  );
}

function ReviewList({ t, fields }: { t: Translate; fields: Shown[] }) {
  return (
    <>
      {fields.map((field) => (
        <div key={field.name}>
          <dt className="text-xs text-foreground-muted">
            {FIELD_ICONS[field.icon] && (
              <Icon
                icon={FIELD_ICONS[field.icon]}
                className="w-3.5 h-3.5 inline mr-0.5 text-foreground-muted"
              />
            )}
            {field.name}
          </dt>
          <dd className="text-foreground">{field.value || t.t("—")}</dd>
        </div>
      ))}
    </>
  );
}

function DayChips({ days, heading }: { days: Days; heading: "h3" | "h4" }) {
  const Heading = heading;
  return (
    <div className="space-y-4">
      {days.map((day) => (
        <div key={day.label}>
          <Heading className="text-xs font-medium text-foreground mb-2">{day.label}</Heading>
          <div className="flex flex-wrap gap-2">
            {day.parts.map((part) => (
              <span
                key={part.value}
                className="inline-block border-2 border-primary bg-primary/5 rounded-full px-4 py-2 text-sm text-foreground min-w-[44px] text-center"
              >
                {part.label}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ReviewStep({ t, data }: { t: Translate; data: ReviewData }) {
  return (
    <>
      <h2 className="text-lg font-semibold mb-1">{t.t("Review & Submit")}</h2>
      <p className="text-sm text-foreground-muted mb-5">
        {t.t("Please review your proposal before submitting.")}
      </p>
      <div className="space-y-4 break-words">
        {data.categoryName && (
          <div className={card}>
            <h3 className={sectionHeading}>{t.t("Category")}</h3>
            <p className="text-foreground">{data.categoryName}</p>
          </div>
        )}
        <div className={card}>
          <h3 className={sectionHeading}>{t.tc("proposal review heading", "Session")}</h3>
          <VisibilityHeader t={t} isPublic first />
          <dl className="space-y-2">
            <div>
              <dt className="text-xs text-foreground-muted">{t.t("Presenter name")}</dt>
              <dd className="text-foreground">{data.facilitatorName}</dd>
            </div>
            <div>
              <dt className="text-xs text-foreground-muted">{t.t("Title")}</dt>
              <dd className="text-foreground">{data.title}</dd>
            </div>
            {data.descriptionHtml && (
              <div>
                <dt className="text-xs text-foreground-muted">{t.t("Description")}</dt>
                <dd
                  className="prose prose-sm dark:prose-invert max-w-none text-foreground prose-p:text-foreground"
                  dangerouslySetInnerHTML={{ __html: data.descriptionHtml }}
                />
              </div>
            )}
            <div>
              <dt className="text-xs text-foreground-muted">{t.t("Max participants")}</dt>
              <dd className="text-foreground">{data.participantsLimit || t.t("No limit")}</dd>
            </div>
            <div>
              <dt className="text-xs text-foreground-muted">{t.t("Minimum age")}</dt>
              <dd className="text-foreground">
                {data.minAge && data.minAge !== "0" ? `${data.minAge}+` : t.t("All ages")}
              </dd>
            </div>
            {data.duration && (
              <div>
                <dt className="text-xs text-foreground-muted">{t.t("Duration")}</dt>
                <dd className="text-foreground">{data.duration}</dd>
              </div>
            )}
            <ReviewList t={t} fields={data.publicSessionFields} />
          </dl>
          {data.privateSessionFields.length > 0 && (
            <>
              <VisibilityHeader t={t} isPublic={false} />
              <dl className="space-y-2">
                <ReviewList t={t} fields={data.privateSessionFields} />
              </dl>
            </>
          )}
        </div>
        <div className={card}>
          <h3 className={sectionHeading}>{t.t("Your Information")}</h3>
          {data.publicPersonalFields.length > 0 && (
            <>
              <VisibilityHeader t={t} isPublic first />
              <dl className="space-y-2">
                <ReviewList t={t} fields={data.publicPersonalFields} />
              </dl>
            </>
          )}
          <VisibilityHeader t={t} isPublic={false} first={data.publicPersonalFields.length === 0} />
          <dl className="space-y-2">
            {data.contactEmail && (
              <div>
                <dt className="text-xs text-foreground-muted">{t.t("Contact Email")}</dt>
                <dd className="text-foreground" data-ph-mask>
                  {data.contactEmail}
                </dd>
              </div>
            )}
            <ReviewList t={t} fields={data.privatePersonalFields} />
          </dl>
        </div>
        {data.availability.length > 0 && (
          <div className={card}>
            <h3 className="text-sm font-medium text-foreground-muted mb-3">
              {t.t("When you could host")}
            </h3>
            <DayChips days={data.availability} heading="h4" />
          </div>
        )}
      </div>
    </>
  );
}

/** Django's proposal wizard: one step at a time, each a form that posts to its own part. */
export default function Propose(props: Props) {
  const translate = translator(props.shell.locale);
  const { t } = translate;
  const parts = `/event/${props.event.slug}/session/propose/parts`;
  const isFirst = props.step === props.steps[0];
  const nav = <Nav t={translate} isFirst={isFirst} />;
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = content.current;
    if (!root || !root.querySelector("input[data-write-in-chips]")) return;
    // A separate file, so a write-in still works as plain text when it does not load.
    import("../write-in-chips").then(
      ({ initWriteInChips }) => initWriteInChips(root),
      () => undefined,
    );
  }, [props.step]);
  const description = props.descriptionHtml ? (
    <div
      className="prose prose-sm dark:prose-invert mb-6"
      dangerouslySetInnerHTML={{ __html: props.descriptionHtml }}
    />
  ) : null;
  const stepper = <Stepper t={translate} steps={props.steps} current={props.step} />;
  let body: ReactNode;
  if (props.step === "details") {
    const data = props.data as DetailsData;
    body = (
      <div id="wizard-content" ref={content} className="flex justify-center">
        <div className="w-full max-w-200 min-w-0">
          {description}
          {data.reusable.length > 0 && <CopyFrom t={translate} data={data} />}
          <DetailsStep
            t={translate}
            data={data}
            action={`${parts}/details`}
            stepper={stepper}
            nav={nav}
          />
        </div>
      </div>
    );
  } else {
    let inner: ReactNode;
    if (props.step === "category") {
      const data = props.data as CategoryData;
      inner = (
        <form method="post" action={`${parts}/category`}>
          <h2 className="text-lg font-semibold mb-1">{t("What would you like to propose?")}</h2>
          <p className="text-sm text-foreground-muted mb-5">
            {t("Choose the type of session you want to run.")}
          </p>
          {data.error && (
            <p className="text-sm text-danger mb-4" role="alert">
              {data.error}
            </p>
          )}
          <div className="space-y-3">
            {data.categories.map((category) => (
              <label key={category.id} className="block cursor-pointer">
                <input
                  type="radio"
                  name="category_id"
                  value={category.id}
                  defaultChecked={data.selected === category.id}
                  className="peer sr-only"
                />
                <div className="border-2 border-border rounded-xl p-5 transition-colors peer-checked:border-primary peer-checked:bg-primary/5 peer-focus-visible:ring-2 peer-focus-visible:ring-primary hover:border-primary/50">
                  <div className="font-medium text-foreground">{category.name}</div>
                  {category.description && (
                    <div className="text-sm text-foreground-muted mt-0.5">
                      {category.description}
                    </div>
                  )}
                </div>
              </label>
            ))}
          </div>
          {nav}
        </form>
      );
    } else if (props.step === "personal") {
      const data = props.data as PersonalData;
      inner = (
        <>
          {props.loginUrl && (
            <div className="mb-4">
              <h2 className="font-semibold mb-1">{t("Have an account?")}</h2>
              <p className="mb-2 text-sm text-foreground-muted">
                {t(
                  "Log in to save your details across submissions, track your proposals, and skip re-entering personal data next time.",
                )}
              </p>
              <a href={props.loginUrl} className="btn btn-primary">
                {t("Log in")}
              </a>
            </div>
          )}
          <h2 className="text-lg font-semibold mb-1">{t("Your Information")}</h2>
          <p className="text-sm text-foreground-muted mb-5">
            {t("Your details — private by default. An 👁 marks what attendees will see.")}
          </p>
          <form
            method="post"
            action={`${parts}/personal`}
            onSubmit={(event) => postGroupsAsLists(event.currentTarget)}
          >
            <div className="space-y-6">
              <div>
                <label
                  htmlFor="id_contact_email"
                  className="block text-sm font-medium text-foreground-secondary mb-1"
                >
                  {t("Contact Email")}{" "}
                  <span className="text-danger" aria-hidden="true">
                    *
                  </span>
                  <span className="sr-only">{t("(required)")}</span>
                </label>
                <input
                  type="email"
                  name="contact_email"
                  id="id_contact_email"
                  defaultValue={data.contactEmail}
                  className={`${control} ${border(Boolean(data.contactError))}`}
                  placeholder={t("Email address for notifications about this proposal")}
                  aria-invalid={data.contactError ? true : undefined}
                  aria-describedby={data.contactError ? "id_contact_email_error" : undefined}
                  required
                />
                {data.contactError && (
                  <p id="id_contact_email_error" className="text-sm text-danger mt-1">
                    {data.contactError}
                  </p>
                )}
                <p className="text-xs text-foreground-muted mt-1">
                  {t("We'll use this email to notify you about your proposal status.")}
                </p>
              </div>
              {data.fields.map((field) => (
                <DynamicField key={field.key} t={translate} field={field} />
              ))}
            </div>
            {nav}
          </form>
        </>
      );
    } else if (props.step === "days") {
      const data = props.data as DaysData;
      inner = (
        <form method="post" action={`${parts}/days`}>
          <h2 className="text-lg font-semibold mb-1">{t("When could you host?")}</h2>
          <p className="text-sm text-foreground-muted mb-5">
            {data.offersSlots
              ? t(
                  "Tick every time slot that would work. The organizers pick the start time within it.",
                )
              : t("Tick every time that would work. We settle the exact hours later.")}
          </p>
          {data.error && (
            <p className="text-sm text-danger mb-4" role="alert">
              {data.error}
            </p>
          )}
          <div className="space-y-5">
            {data.days.map((day) => (
              <div key={day.label}>
                <h3 className="text-sm font-medium text-foreground mb-2">{day.label}</h3>
                <div className="flex flex-wrap gap-2">
                  {day.parts.map((part) => (
                    <label
                      key={part.value}
                      className="relative inline-flex items-center px-3 py-2 rounded-lg bg-bg-tertiary text-sm font-medium text-foreground whitespace-nowrap cursor-pointer select-none transition-colors hover:bg-border has-checked:bg-primary-light has-checked:text-primary has-focus-visible:ring-2 has-focus-visible:ring-primary/50"
                    >
                      <input
                        type="checkbox"
                        id={`availability-${part.value}`}
                        name="availability[]"
                        value={part.value}
                        defaultChecked={part.selected}
                        className="absolute inset-0 opacity-0 cursor-pointer"
                      />
                      <span>{part.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {nav}
        </form>
      );
    } else {
      inner = (
        <>
          <ReviewStep t={translate} data={props.data as ReviewData} />
          {/* NOTE: Django posts the proposal in the background (htmx) and leaves the review on
              screen until the server answers with where to go; Back stays a page load. */}
          <form
            method="post"
            action={`/event/${props.event.slug}/session/propose/do/submit`}
            onSubmit={(event) => {
              const submitter = (event.nativeEvent as SubmitEvent).submitter;
              if (submitter?.getAttribute("name") === "back") return;
              event.preventDefault();
              router.post(event.currentTarget.action, {});
            }}
          >
            <div className="flex flex-col sm:grid sm:grid-cols-2 gap-3 pt-6">
              <button type="submit" className="btn btn-primary">
                {t("Submit Proposal")}
              </button>
              <button
                type="submit"
                formAction={`${parts}/review`}
                name="back"
                value="1"
                className="btn btn-secondary sm:order-first"
              >
                ← {t("Back")}
              </button>
            </div>
          </form>
        </>
      );
    }
    body = (
      <div id="wizard-content" ref={content} className="card card-body max-w-2xl mx-auto w-full">
        {description}
        {stepper}
        {inner}
      </div>
    );
  }
  return (
    <Shell
      shell={props.shell}
      header={<h1 className={HEADER_TITLE}>{t("Propose Session")}</h1>}
      description={`${t("Submit a session proposal for")} ${props.event.name}`}
    >
      {body}
      <p className="max-w-2xl mx-auto mt-6 text-sm text-center text-foreground-muted">
        {t(
          "Proposals are reviewed by organizers. You'll be notified when yours is accepted and added to the agenda.",
        )}
      </p>
    </Shell>
  );
}
