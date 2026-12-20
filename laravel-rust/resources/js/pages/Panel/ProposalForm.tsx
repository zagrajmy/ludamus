import { Link, router, usePage } from "@inertiajs/react";
import { type FormEvent, useRef, useState } from "react";

import type { CategoryOption as Category } from "../../generated/CategoryOption";
import type { Named } from "../../generated/Named";
import type { ProposalAvailabilityDay as AvailabilityDay } from "../../generated/ProposalAvailabilityDay";
import type { ProposalCategoryAnswers as CategoryAnswers } from "../../generated/ProposalCategoryAnswers";
import type { ProposalFacilitatorPersonal as FacilitatorPersonal } from "../../generated/ProposalFacilitatorPersonal";
import type { ProposalFormValues as Values } from "../../generated/ProposalFormValues";
import type { Translate } from "../../i18n";
import type { ShellProps } from "../../layouts/Shell";

import { Icon } from "../../components/Icon";
import { checkOutline, plusOutline } from "../../components/icons";
import { MarkdownTextarea } from "../../components/MarkdownTextarea";
import { PersonalFields, withRefusal } from "../../components/PersonalFields";
import { required } from "../../components/RequiredMark";
import { useWriteInChips } from "../../components/WriteInChips";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { CheckboxToggle } from "../../tessera/Checkbox";
import { DynamicField } from "../../tessera/DynamicField";
import { Dropzone, type Picked } from "../../tessera/FileInput";
import { Stepper } from "../../tessera/Stepper";

const FORM_ID = "proposal-form";
const CUSTOM = "custom";
const LIST_KEYS = new Set([
  "facilitator_ids",
  "track_ids",
  "remove_field_ids",
  "availability",
  "personal_data_facilitator_ids",
]);
const COVER_ACCEPT = "image/jpeg,image/png,image/webp,image/avif";
const UNPICKED: Picked = { file: null, clear: false };

type Props = {
  shell: ShellProps;
  chrome: Chrome;
  proposal: { id: number; title: string; next: string } | null;
  values: Values;
  categories: Category[];
  facilitators: Named[];
  tracks: Named[];
  answers: CategoryAnswers[];
  availability: AvailabilityDay[];
  personalData: FacilitatorPersonal[];
  cancel: string;
  maxHours: number;
  maxMinutes: number;
};

type Errors = Record<string, string | undefined>;
type T = Translate["t"];

const input =
  "w-full border rounded-lg px-4 py-2 bg-bg-secondary focus:outline-none focus:ring-2 focus:ring-primary";
const labelClass = "block text-sm font-medium text-foreground-secondary mb-1";

function FieldError({ id, message }: { id: string; message: string | undefined }) {
  return message ? (
    <p id={id} className="text-xs mt-1 text-danger">
      {message}
    </p>
  ) : null;
}

/** Django's `tessera_field` for a text-like input: label, control, help, error. */
function Field({
  name,
  label,
  errors,
  help,
  children,
}: {
  name: string;
  label: React.ReactNode;
  errors: Errors;
  help?: string;
  children: (describedBy: string | undefined, invalid: boolean) => React.ReactNode;
}) {
  const error = errors[name];
  const ids = [help ? `id_${name}_help` : "", error ? `id_${name}_errors` : ""].filter(Boolean);
  return (
    <div>
      <label htmlFor={`id_${name}`} className={labelClass}>
        {label}
      </label>
      {children(ids.length > 0 ? ids.join(" ") : undefined, error !== undefined)}
      {help && (
        <p id={`id_${name}_help`} className="text-xs mt-1 text-foreground-muted">
          {help}
        </p>
      )}
      <FieldError id={`id_${name}_errors`} message={error} />
    </div>
  );
}

const border = (invalid: boolean) => (invalid ? "border-danger" : "border-border");

/** A labelled `Stepper`, as `parts/proposal-duration.html` stacks them. */
function StepperField({
  name,
  label,
  initial,
  max,
  invalid,
  t,
}: {
  name: string;
  label: string;
  initial: string;
  max: number;
  invalid: boolean;
  t: T;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={`id_${name}`} className={labelClass}>
        {label}
      </label>
      <Stepper
        name={name}
        label={label}
        initial={initial}
        max={max}
        invalid={invalid}
        describedBy={invalid ? `id_${name}_errors` : undefined}
        t={t}
      />
    </div>
  );
}

/** Django's `parts/proposal-session-fields.html`, re-rendered whenever the category changes. */
function SessionFields({
  category,
  answers,
  values,
  errors,
  maxHours,
  maxMinutes,
  t,
}: {
  category: Category | undefined;
  answers: CategoryAnswers | undefined;
  values: Values;
  errors: Errors;
  maxHours: number;
  maxMinutes: number;
  t: T;
}) {
  const offered = category?.durations ?? [];
  const sameCategory = String(category?.id ?? "") === values.categoryId;
  const [duration, setDuration] = useState(sameCategory ? values.duration : "");
  const stepperErrors = [errors.duration_hours, errors.duration_minutes].filter(Boolean);
  const sessionFields = useRef<HTMLDivElement>(null);
  useWriteInChips(sessionFields, answers);
  return (
    <div id="proposal-session-fields" className="space-y-6">
      <div className="card">
        <div className="card-body">
          <h3 className="text-lg font-semibold text-foreground mb-2">
            {t("Participants and duration")}
          </h3>
          <div className="space-y-4">
            <Field
              name="participants_limit"
              label={t("Participants Limit")}
              errors={errors}
              help={t("Empty or 0 = no enrollment")}
            >
              {(describedBy, invalid) => (
                <input
                  type="number"
                  min={0}
                  id="id_participants_limit"
                  name="participants_limit"
                  defaultValue={values.participantsLimit}
                  aria-describedby={describedBy}
                  aria-invalid={invalid || undefined}
                  className={`${input} ${border(invalid)}`}
                />
              )}
            </Field>
            <div>
              {offered.length > 0 && (
                <Field name="duration" label={t("Duration")} errors={errors}>
                  {(describedBy, invalid) => (
                    <select
                      id="id_duration"
                      name="duration"
                      value={duration}
                      onChange={(event) => setDuration(event.target.value)}
                      aria-describedby={describedBy}
                      aria-invalid={invalid || undefined}
                      className={`${input} ${border(invalid)}`}
                    >
                      <option value="">---</option>
                      {offered.map((choice) => (
                        <option key={choice.value} value={choice.value}>
                          {choice.label}
                        </option>
                      ))}
                      <option value={CUSTOM}>{t("Custom")}</option>
                    </select>
                  )}
                </Field>
              )}
              <fieldset hidden={offered.length > 0 && duration !== CUSTOM}>
                <legend className={offered.length > 0 ? "sr-only" : `${labelClass} block`}>
                  {offered.length > 0 ? t("Custom duration") : t("Duration")}
                </legend>
                <div className="flex items-end gap-3">
                  <StepperField
                    name="duration_hours"
                    label={t("Hours")}
                    initial={sameCategory ? values.durationHours : ""}
                    max={maxHours}
                    invalid={errors.duration_hours !== undefined}
                    t={t}
                  />
                  <StepperField
                    name="duration_minutes"
                    label={t("Minutes")}
                    initial={sameCategory ? values.durationMinutes : ""}
                    max={maxMinutes}
                    invalid={errors.duration_minutes !== undefined}
                    t={t}
                  />
                </div>
                {stepperErrors.length > 0 && (
                  <div role="alert">
                    <FieldError id="id_duration_hours_errors" message={errors.duration_hours} />
                    <FieldError id="id_duration_minutes_errors" message={errors.duration_minutes} />
                  </div>
                )}
              </fieldset>
            </div>
          </div>
        </div>
      </div>
      {answers !== undefined && answers.fields.length > 0 && (
        <div className="card">
          <div className="card-body" ref={sessionFields}>
            <h3 className="text-lg font-semibold text-foreground mb-2">{t("Session Fields")}</h3>
            {answers.fields.map((field) => (
              <DynamicField key={field.key} field={withRefusal(field, errors)} />
            ))}
          </div>
        </div>
      )}
      {answers !== undefined && answers.orphans.length > 0 && (
        <div className="card">
          <div className="card-body">
            <h3 className="text-lg font-semibold text-foreground mb-2">
              {t("Answers outside this category")}
            </h3>
            <p className="text-sm text-foreground-muted mb-4">
              {t(
                "This program item has answers to questions its category no longer asks. They stay as they are unless you remove them.",
              )}
            </p>
            <ul className="space-y-4">
              {answers.orphans.map((orphan) => (
                <li key={orphan.fieldId} className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground-secondary">{orphan.name}</p>
                    <p className="text-sm text-foreground break-words">{orphan.value}</p>
                  </div>
                  <label className="flex items-center gap-2 text-sm text-foreground-muted shrink-0">
                    <input
                      type="checkbox"
                      name="remove_field_ids"
                      value={orphan.fieldId}
                      aria-label={t("Remove %(name)s", { name: orphan.name })}
                      className="size-4"
                    />
                    {t("Remove")}
                  </label>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

/** Django's `parts/facilitator-picker.html`: search-first, the ticked rows always shown. */
function FacilitatorPicker({
  facilitators,
  initial,
  t,
}: {
  facilitators: Named[];
  initial: number[];
  t: T;
}) {
  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState(() => new Set(initial));
  const needle = query.trim().toLowerCase();
  const shown = (facilitator: Named) =>
    needle === "" ? checked.has(facilitator.id) : facilitator.name.toLowerCase().includes(needle);
  const none = needle !== "" && !facilitators.some(shown);
  const toggle = (id: number) =>
    setChecked((before) => {
      const after = new Set(before);
      if (after.has(id)) after.delete(id);
      else after.add(id);
      return after;
    });
  return (
    <div>
      <div className="mb-4">
        <input
          type="text"
          id="facilitator-search"
          placeholder={t("Search by name…")}
          aria-label={t("Search facilitators by name")}
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className={`${input} border-border`}
        />
      </div>
      <div className="space-y-2" id="facilitator-list">
        {facilitators.map((facilitator) => (
          <label
            key={facilitator.id}
            hidden={!shown(facilitator)}
            className="flex items-center gap-2 text-sm py-3 rounded-md hover:bg-foreground/5"
          >
            <input
              type="checkbox"
              name="facilitator_ids"
              value={facilitator.id}
              checked={checked.has(facilitator.id)}
              onChange={() => toggle(facilitator.id)}
              className="size-4"
            />
            {facilitator.name}
          </label>
        ))}
      </div>
      <p id="no-facilitators-found" className="text-sm text-foreground-muted mt-2" hidden={!none}>
        {t("No facilitators match your search.")}
      </p>
    </div>
  );
}

function formData(form: HTMLFormElement): Record<string, string | string[]> {
  const data: Record<string, string | string[]> = { facilitator_ids: [], track_ids: [] };
  for (const [key, value] of new FormData(form)) {
    if (typeof value !== "string") continue;
    // A checkbox group posts `name[]`; it travels as a list under `name`.
    const name = key.endsWith("[]") ? key.slice(0, -2) : key;
    const before = data[name];
    if (LIST_KEYS.has(key) || name !== key) {
      data[name] = [...(Array.isArray(before) ? before : []), value];
    } else {
      data[key] = value;
    }
  }
  return data;
}

/** Django's `panel/parts/availability-picker.html`: one toggle per time the event offers. */
function AvailabilityPicker({ days, t }: { days: AvailabilityDay[]; t: T }) {
  return (
    <div className="card">
      <div className="card-body">
        <input type="hidden" name="availability_submitted" value="1" />
        <fieldset>
          <legend className="text-lg font-semibold text-foreground mb-2">
            {t("When the facilitator could host")}
          </legend>
          <p className="text-sm text-foreground-muted mb-4">
            {t(
              "Times that would work for this session. These are preferences, not a final schedule.",
            )}
          </p>
          <div className="space-y-4">
            {days.map((day) => (
              <div key={day.label}>
                <h4 className="text-sm font-medium text-foreground mb-2">{day.label}</h4>
                <div className="flex flex-wrap gap-2">
                  {day.parts.map((part) => (
                    <CheckboxToggle
                      key={part.value}
                      id={`availability-${part.value}`}
                      name="availability"
                      value={part.value}
                      label={part.label}
                      defaultChecked={part.selected}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </fieldset>
      </div>
    </div>
  );
}

/** Django's "Facilitator personal data" card: the event's questions, once per facilitator. */
function PersonalData({
  cards,
  errors,
  t,
}: {
  cards: FacilitatorPersonal[];
  errors: Errors;
  t: T;
}) {
  return (
    <div className="card">
      <div className="card-body">
        <input type="hidden" name="personal_data_submitted" value="1" />
        <h3 className="text-lg font-semibold text-foreground mb-2">
          {t("Facilitator personal data")}
        </h3>
        <p className="text-sm text-foreground-muted mb-4">
          {t("Personal-data answers for each assigned facilitator.")}
        </p>
        <div className="space-y-3">
          {cards.map((card) => (
            <details
              key={card.id}
              className="border border-border rounded-lg"
              open={card.fields.some((field) => errors[field.key] !== undefined) || undefined}
            >
              <summary className="cursor-pointer px-4 py-2 text-sm font-medium text-foreground">
                {card.name}
              </summary>
              <div className="px-4 pb-4 pt-2">
                <input type="hidden" name="personal_data_facilitator_ids" value={card.id} />
                <PersonalFields fields={card.fields} errors={errors} />
              </div>
            </details>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Django's `panel/proposal-form.html`: create a proposal by hand, or edit one. */
export default function ProposalForm({
  shell,
  chrome,
  proposal,
  values,
  categories,
  facilitators,
  tracks,
  answers,
  availability,
  personalData,
  cancel,
  maxHours,
  maxMinutes,
}: Props) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Errors;
  const [categoryId, setCategoryId] = useState(values.categoryId);
  const [swaps, setSwaps] = useState(0);
  const [busy, setBusy] = useState(false);
  const [cover, setCover] = useState<Picked>(UNPICKED);
  const base = `/panel/event/${chrome.event.slug}/proposals`;
  const action = proposal ? `${base}/${proposal.id}/edit/` : `${base}/create/`;
  const category = categories.find((option) => String(option.id) === categoryId);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data: Record<string, string | string[] | File> = formData(event.currentTarget);
    if (cover.file) data.cover_image = cover.file;
    else if (cover.clear) data["cover_image-clear"] = "on";
    router.post(action, data, {
      forceFormData: true,
      preserveState: true,
      preserveScroll: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };

  const actions = (
    <div className="flex items-center space-x-3">
      <Link href={cancel} className="btn btn-secondary px-4 py-2 text-sm">
        {t("Cancel")}
      </Link>
      <button
        type="submit"
        form={FORM_ID}
        className="btn btn-primary px-4 py-2 text-sm"
        disabled={busy}
      >
        <Icon icon={proposal ? checkOutline : plusOutline} className="w-4 h-4" />
        <span className="btn-label">{proposal ? t("Save") : t("Create Proposal")}</span>
      </button>
    </div>
  );

  return (
    <PanelLayout
      shell={shell}
      chrome={chrome}
      active="proposals"
      title={proposal ? proposal.title : t("New Proposal")}
      subtitle={`${chrome.event.name} · ${t("Proposals")}`}
      actions={actions}
    >
      {errors.form && (
        <div className="px-4 pt-4 lg:px-6 lg:pt-6">
          <div
            role="alert"
            className="rounded-lg border border-danger bg-danger/10 p-3 text-sm text-danger"
          >
            {errors.form}
          </div>
        </div>
      )}
      <form
        id={FORM_ID}
        method="post"
        action={action}
        onSubmit={submit}
        className="p-4 lg:p-6 grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6 items-start"
      >
        {proposal && proposal.next !== "" && (
          <input type="hidden" name="next" value={proposal.next} />
        )}
        <div className="card">
          <div className="card-body">
            <h3 className="text-lg font-semibold text-foreground mb-2">{t("Proposal Details")}</h3>
            <div className="space-y-6">
              <Field name="title" label={required(t, t("Title"))} errors={errors}>
                {(describedBy, invalid) => (
                  <input
                    type="text"
                    id="id_title"
                    name="title"
                    maxLength={255}
                    required
                    defaultValue={values.title}
                    aria-describedby={describedBy}
                    aria-invalid={invalid || undefined}
                    className={`${input} ${border(invalid)}`}
                  />
                )}
              </Field>
              {categories.length > 0 && (
                <Field name="category_id" label={required(t, t("Category"))} errors={errors}>
                  {(describedBy, invalid) => (
                    <select
                      id="id_category_id"
                      name="category_id"
                      value={categoryId}
                      onChange={(event) => {
                        setCategoryId(event.target.value);
                        setSwaps((count) => count + 1);
                      }}
                      aria-describedby={describedBy}
                      aria-invalid={invalid || undefined}
                      className={`${input} ${border(invalid)}`}
                    >
                      <option value="">{t("— Select category —")}</option>
                      {categories.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.name}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              )}
              <div>
                <p className={labelClass}>{t("Cover image")}</p>
                <Dropzone
                  id="id_cover_image"
                  name="cover_image"
                  label={t("Cover image")}
                  accept={COVER_ACCEPT}
                  initialUrl={values.coverUrl ?? ""}
                  initialName={values.coverName}
                  error={errors.cover_image}
                  crop="card"
                  onPick={setCover}
                  t={t}
                />
                <p id="id_cover_image_help" className="text-xs text-foreground-muted mt-1">
                  {t(
                    "1280×720 (16:9) works best. Cards and shared links show roughly the middle 60% of its height, so keep what matters inside the dashed frame. Max 8 MB. JPG, PNG, WebP, or AVIF.",
                  )}
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field
                  name="facilitator_name"
                  label={required(t, t("Presenter name"))}
                  errors={errors}
                >
                  {(describedBy, invalid) => (
                    <input
                      type="text"
                      id="id_facilitator_name"
                      name="facilitator_name"
                      maxLength={255}
                      required
                      defaultValue={values.facilitatorName}
                      aria-describedby={describedBy}
                      aria-invalid={invalid || undefined}
                      className={`${input} ${border(invalid)}`}
                    />
                  )}
                </Field>
                <Field name="contact_email" label={t("Contact Email")} errors={errors}>
                  {(describedBy, invalid) => (
                    <input
                      type="email"
                      id="id_contact_email"
                      name="contact_email"
                      defaultValue={values.contactEmail}
                      aria-describedby={describedBy}
                      aria-invalid={invalid || undefined}
                      className={`${input} ${border(invalid)}`}
                    />
                  )}
                </Field>
              </div>
              <Field
                name="description"
                label={t("Description")}
                errors={errors}
                help={t("Supports Markdown formatting.")}
              >
                {(describedBy, invalid) => (
                  <MarkdownTextarea
                    id="id_description"
                    name="description"
                    rows={5}
                    defaultValue={values.description}
                    describedBy={describedBy}
                    invalid={invalid}
                    published
                  />
                )}
              </Field>
              <Field name="min_age" label={t("Minimum Age")} errors={errors}>
                {(describedBy, invalid) => (
                  <input
                    type="number"
                    min={0}
                    id="id_min_age"
                    name="min_age"
                    defaultValue={values.minAge}
                    aria-describedby={describedBy}
                    aria-invalid={invalid || undefined}
                    className={`${input} ${border(invalid)}`}
                  />
                )}
              </Field>
            </div>
          </div>
        </div>
        <SessionFields
          key={swaps}
          category={category}
          answers={answers.find((entry) => String(entry.categoryId) === categoryId)}
          values={values}
          errors={errors}
          maxHours={maxHours}
          maxMinutes={maxMinutes}
          t={t}
        />
        {facilitators.length > 0 ? (
          <div className="card">
            <div className="card-body">
              <h3 className="text-lg font-semibold text-foreground mb-2">
                {t("Facilitators")}
                {!proposal && <span className="text-danger ml-0.5">*</span>}
              </h3>
              <FacilitatorPicker
                facilitators={facilitators}
                initial={values.facilitatorIds}
                t={t}
              />
            </div>
          </div>
        ) : (
          !proposal && (
            <div className="card">
              <div className="card-body">
                <h3 className="text-lg font-semibold text-foreground mb-2">
                  {t("Facilitators")}
                  <span className="text-danger ml-0.5">*</span>
                </h3>
                <p className="text-sm text-foreground-muted">
                  {t("This event has no facilitators yet.")}
                  <a
                    href={`/panel/event/${chrome.event.slug}/facilitators/create/`}
                    target="_blank"
                    rel="noopener"
                    className="text-primary underline hover:no-underline ml-1"
                  >
                    {t("Create one first")}
                  </a>
                </p>
              </div>
            </div>
          )
        )}
        {tracks.length > 0 && (
          <div className="card">
            <div className="card-body">
              <h3 className="text-lg font-semibold text-foreground mb-2">{t("Tracks")}</h3>
              <p className="text-sm text-foreground-muted mb-4">
                {t("Assign this proposal to one or more programme tracks.")}
              </p>
              <div className="space-y-2">
                {tracks.map((track) => (
                  <label key={track.id} className="flex items-center gap-2 py-2 text-sm">
                    <input
                      type="checkbox"
                      name="track_ids"
                      value={track.id}
                      defaultChecked={values.trackIds.includes(track.id)}
                      className="size-4"
                    />
                    {track.name}
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}
        {availability.length > 0 && <AvailabilityPicker days={availability} t={t} />}
        {personalData.length > 0 && <PersonalData cards={personalData} errors={errors} t={t} />}
      </form>
    </PanelLayout>
  );
}
