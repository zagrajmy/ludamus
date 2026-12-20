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

import { CoverDesignerLink } from "../../components/CoverDesignerLink";
import { checkOutline, plusOutline } from "../../components/icons";
import { MarkdownTextarea } from "../../components/MarkdownTextarea";
import { PersonalFields, withRefusal } from "../../components/PersonalFields";
import { useWriteInChips } from "../../components/WriteInChips";
import { translator } from "../../i18n";
import { type Chrome, PanelLayout } from "../../layouts/Panel";
import { Button } from "../../tessera/Button";
import { Checkbox, CheckboxToggle } from "../../tessera/Checkbox";
import { DynamicField } from "../../tessera/DynamicField";
import { Field, FormErrors } from "../../tessera/Field";
import { FileField, type Picked } from "../../tessera/FileInput";
import { HiddenInput, Input } from "../../tessera/Input";
import { Label, Legend } from "../../tessera/Label";
import { Select } from "../../tessera/Select";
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
      <Label htmlFor={`id_${name}`}>{label}</Label>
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

function StepperError({ name, message }: { name: string; message: string | undefined }) {
  return message === undefined ? null : (
    <div id={`id_${name}_errors`} role="alert">
      <p className="text-xs mt-1 text-danger">{message}</p>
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
            <div>
              <Field
                name="participants_limit"
                label={t("Participants Limit")}
                help={t("Empty or 0 = no enrollment")}
                error={errors.participants_limit}
              >
                <Input type="number" min={0} defaultValue={values.participantsLimit} />
              </Field>
            </div>
            <div>
              {offered.length > 0 && (
                <Field name="duration" label={t("Duration")} error={errors.duration}>
                  <Select
                    value={duration}
                    onChange={(event) => setDuration(event.target.value)}
                    options={[
                      { value: "", label: "---" },
                      ...offered,
                      { value: CUSTOM, label: t("Custom") },
                    ]}
                  />
                </Field>
              )}
              <fieldset hidden={offered.length > 0 && duration !== CUSTOM}>
                <Legend
                  bare
                  className={
                    offered.length > 0
                      ? "sr-only"
                      : "block text-sm font-medium text-foreground-secondary mb-1"
                  }
                >
                  {offered.length > 0 ? t("Custom duration") : t("Duration")}
                </Legend>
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
                <StepperError name="duration_hours" message={errors.duration_hours} />
                <StepperError name="duration_minutes" message={errors.duration_minutes} />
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
                    <Checkbox
                      name="remove_field_ids"
                      value={orphan.fieldId}
                      aria-label={t("Remove %(name)s", { name: orphan.name })}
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
        <Input
          id="facilitator-search"
          placeholder={t("Search by name…")}
          aria-label={t("Search facilitators by name")}
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="space-y-2" id="facilitator-list">
        {facilitators.map((facilitator) => (
          <label
            key={facilitator.id}
            hidden={!shown(facilitator)}
            className="flex items-center gap-2 text-sm py-3 rounded-md hover:bg-foreground/5"
          >
            <Checkbox
              name="facilitator_ids"
              value={facilitator.id}
              checked={checked.has(facilitator.id)}
              onChange={() => toggle(facilitator.id)}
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
        <HiddenInput name="availability_submitted" value="1" />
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
        <HiddenInput name="personal_data_submitted" value="1" />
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
                <HiddenInput name="personal_data_facilitator_ids" value={card.id} />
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
      <Button form={FORM_ID} icon={proposal ? checkOutline : plusOutline} disabled={busy}>
        {proposal ? t("Save") : t("Create Proposal")}
      </Button>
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
          <FormErrors errors={[errors.form]} />
        </div>
      )}
      <form
        id={FORM_ID}
        method="post"
        action={action}
        onSubmit={submit}
        className="p-4 lg:p-6 grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6 items-start"
      >
        {proposal && proposal.next !== "" && <HiddenInput name="next" value={proposal.next} />}
        <div className="card">
          <div className="card-body">
            <h3 className="text-lg font-semibold text-foreground mb-2">{t("Proposal Details")}</h3>
            <div className="space-y-6">
              <div>
                <Field name="title" label={t("Title")} required error={errors.title}>
                  <Input maxLength={255} defaultValue={values.title} />
                </Field>
              </div>
              {categories.length > 0 && (
                <div>
                  <div className="flex items-center gap-1 mb-1">
                    <Label htmlFor="id_category_id" required>
                      {t("Category")}
                    </Label>
                  </div>
                  <Select
                    id="id_category_id"
                    name="category_id"
                    value={categoryId}
                    onChange={(event) => {
                      setCategoryId(event.target.value);
                      setSwaps((count) => count + 1);
                    }}
                    aria-invalid={errors.category_id !== undefined || undefined}
                    aria-describedby={errors.category_id ? "id_category_id_errors" : undefined}
                    options={[
                      { value: "", label: t("— Select category —") },
                      ...categories.map((option) => ({ value: option.id, label: option.name })),
                    ]}
                  />
                  {errors.category_id && (
                    <p id="id_category_id_errors" className="text-xs mt-1 text-danger">
                      {errors.category_id}
                    </p>
                  )}
                </div>
              )}
              <div>
                <FileField
                  name="cover_image"
                  label={t("Cover image")}
                  accept={COVER_ACCEPT}
                  initialUrl={values.coverUrl ?? ""}
                  initialName={values.coverName}
                  error={errors.cover_image}
                  crop="card"
                  help={t(
                    "1280×720 (16:9) works best. Cards and shared links show roughly the middle 60% of its height, so keep what matters inside the dashed frame. Max 8 MB. JPG, PNG, WebP, or AVIF.",
                  )}
                  designer={
                    <CoverDesignerLink
                      inputId="id_cover_image"
                      locale={shell.locale}
                      crop="card"
                      t={t}
                    />
                  }
                  onPick={setCover}
                  t={t}
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Field
                    name="facilitator_name"
                    label={t("Presenter name")}
                    required
                    error={errors.facilitator_name}
                  >
                    <Input maxLength={255} defaultValue={values.facilitatorName} />
                  </Field>
                </div>
                <div>
                  <Field
                    name="contact_email"
                    label={t("Contact Email")}
                    error={errors.contact_email}
                  >
                    <Input type="email" defaultValue={values.contactEmail} />
                  </Field>
                </div>
              </div>
              <div>
                <Field
                  name="description"
                  label={t("Description")}
                  help={t("Supports Markdown formatting.")}
                  error={errors.description}
                >
                  <MarkdownTextarea
                    id="id_description"
                    name="description"
                    rows={5}
                    defaultValue={values.description}
                    invalid={errors.description !== undefined}
                    published
                  />
                </Field>
              </div>
              <div>
                <Field name="min_age" label={t("Minimum Age")} error={errors.min_age}>
                  <Input type="number" min={0} defaultValue={values.minAge} />
                </Field>
              </div>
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
                    <Checkbox
                      name="track_ids"
                      value={track.id}
                      defaultChecked={values.trackIds.includes(track.id)}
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
