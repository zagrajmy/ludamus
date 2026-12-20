import { router } from "@inertiajs/react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Avatar } from "../components/Avatar";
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
import { useWriteInChips } from "../components/WriteInChips";
import { translator, type Translate } from "../i18n";
import { Shell, type ShellProps, HEADER_TITLE } from "../layouts/Shell";
import { readControls, writeControls, type CopyValues } from "../propose-copy";
import { ActionDropdown, ActionDropdownItem } from "../tessera/ActionDropdown";
import { Button, Pressable } from "../tessera/Button";
import { Checkbox, CheckboxToggle } from "../tessera/Checkbox";
import { DynamicField, EyeIcon } from "../tessera/DynamicField";
import { FieldError, FieldScope, HelpText } from "../tessera/Field";
import { Dropzone, FileHelp } from "../tessera/FileInput";
import { InplaceUnit, inplaceLook } from "../tessera/Inplace";
import { HiddenInput, Input } from "../tessera/Input";
import { Label, Legend, RequiredMark } from "../tessera/Label";
import { Radio } from "../tessera/Radio";
import { Select } from "../tessera/Select";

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

const COVER_ACCEPT = "image/jpeg,image/png,image/webp,image/avif";
const sectionHeading = "text-sm font-medium text-foreground-muted mb-2";
const card = "border border-border rounded-2xl p-5";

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

/** Django's `_nav.html`: Continue submits the step; Back posts it back without saving. */
function Nav({ t, isFirst, submit }: { t: Translate; isFirst: boolean; submit?: string }) {
  return (
    <div
      className={
        isFirst ? "flex justify-end pt-6" : "flex flex-col sm:grid sm:grid-cols-2 gap-3 pt-6"
      }
    >
      <Button size="btn" fullWidthMobile={false}>
        {submit ?? `${t.t("Continue")} →`}
      </Button>
      {!isFirst && (
        <Button
          variant="secondary"
          size="btn"
          fullWidthMobile={false}
          name="back"
          value="1"
          formNoValidate
          className="sm:order-first"
        >
          ← {t.t("Back")}
        </Button>
      )}
    </div>
  );
}

/** Django's `_session_fact.html`: one fact of the session, named above it when it is a field. */
function Fact({
  label,
  labelFor,
  icon,
  children,
}: {
  label?: string;
  labelFor?: string;
  icon?: IconData;
  children: ReactNode;
}) {
  const glyph = icon && <Icon icon={icon} className="size-4 shrink-0 text-foreground-muted/80" />;
  if (label === undefined) {
    return (
      <span className="inline-flex items-center gap-1.5 min-w-0">
        {glyph}
        {children}
      </span>
    );
  }
  return (
    <div className="grid gap-0.5 min-w-0">
      <Label bare htmlFor={labelFor} className="text-xs text-foreground-muted">
        {label}
      </Label>
      <span className="inline-flex items-center gap-3 min-w-0">
        {glyph}
        {children}
      </span>
    </div>
  );
}

/** Django's `_copy_from.html`: fill the step from an earlier session, and undo it. */
function CopyFrom({ t, data }: { t: Translate; data: DetailsData }) {
  const [copied, setCopied] = useState(false);
  const snapshot = useRef<CopyValues | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const form = () => document.getElementById("propose-details-form");
  // NOTE: as `propose-copy.ts`: focus goes to Undo after a copy, which closes the menu
  // (`menu.ts` closes on focus leaving it), and back to the menu's button after an undo.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    panel.current
      ?.querySelector<HTMLElement>(copied ? "[data-propose-copy-undo]" : "[data-menu-button]")
      ?.focus();
  }, [copied]);
  const pick = (values: CopyValues) => {
    const target = form();
    if (!(target instanceof HTMLFormElement)) return;
    snapshot.current ??= readControls(target, Object.keys(values));
    writeControls(target, values);
    moved.current = true;
    setCopied(true);
  };
  const undo = () => {
    const target = form();
    if (target instanceof HTMLFormElement && snapshot.current)
      writeControls(target, snapshot.current);
    snapshot.current = null;
    moved.current = true;
    setCopied(false);
  };
  return (
    <div
      ref={panel}
      className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 mb-2 text-sm"
      data-propose-copy="propose-details-form"
    >
      <span
        className="inline-flex items-center gap-1 font-medium text-success-text"
        hidden={!copied}
        data-propose-copied=""
      >
        <Icon icon={checkMini} className="size-3.5" />
        <span className="max-sm:sr-only">{t.t("Copied")}</span>
      </span>
      <Pressable
        className="font-medium text-primary underline underline-offset-3"
        hidden={!copied}
        data-propose-copy-undo=""
        onClick={undo}
      >
        {t.t("Undo")}
      </Pressable>
      <ActionDropdown
        id="propose-copy-menu"
        align="end"
        hover={false}
        triggerClassName="inline-flex items-center gap-1 min-h-11 font-medium text-foreground-muted transition-colors duration-150 hover:duration-0 hover:text-foreground aria-expanded:text-foreground"
        trigger={
          <>
            <Icon icon={documentDuplicateMini} className="size-4 shrink-0" />
            {t.t("Copy from an earlier session")}
            <Icon icon={chevronDownMini} className="size-4 shrink-0" />
          </>
        }
      >
        {data.reusable.map((session) => (
          <ActionDropdownItem
            key={session.id}
            detail={session.eventName}
            onClick={() => pick(session.values)}
          >
            {session.title}
          </ActionDropdownItem>
        ))}
        <p className="max-w-72 px-3 pt-2 pb-1 border-t border-border text-xs text-foreground-muted whitespace-normal">
          {t.t(
            "Copies the title, description and answers. Time slots, tracks and the cover stay as they are.",
          )}
        </p>
      </ActionDropdown>
      <p className="sr-only" role="status" data-propose-copy-status="">
        {copied ? t.t("Copied") : ""}
      </p>
    </div>
  );
}

/** The session step: the session as its modal will read, written in place. */
function DetailsStep({
  t,
  data,
  viewer,
  action,
  stepper,
  nav,
}: {
  t: Translate;
  data: DetailsData;
  viewer: ShellProps["viewer"];
  action: string;
  stepper: ReactNode;
  nav: ReactNode;
}) {
  const { values, errors } = data;
  const [coverCleared, setCoverCleared] = useState(false);
  const sole = data.durations.length === 1 ? data.durations[0] : null;
  const error = (key: Builtin) => errors[key].join(" ") || undefined;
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
                <FieldScope name="title" required error={error("title")}>
                  <Label bare className="sr-only">
                    {t.t("Title")}
                  </Label>
                  <Input
                    bare
                    maxLength={255}
                    defaultValue={values.title}
                    placeholder={t.t("Session title")}
                    className={inplaceLook("text")}
                  />
                  <FieldError />
                </FieldScope>
              </div>
              <div className="flex items-center justify-between gap-3 mb-4 flex-wrap text-sm">
                {viewer !== null && (
                  <Avatar name={viewer.name} url={viewer.avatarUrl} size="size-9" />
                )}
                <div className="flex flex-1 min-w-0 font-medium text-foreground">
                  <FieldScope name="facilitator_name" required error={error("facilitator_name")}>
                    <Label bare className="sr-only">
                      {t.t("Presenter name")}
                    </Label>
                    <Input
                      bare
                      maxLength={255}
                      defaultValue={values.facilitator_name}
                      placeholder={t.t("Your name or nickname")}
                      className={inplaceLook("fit")}
                    />
                    <FieldError />
                  </FieldScope>
                </div>
              </div>
              <div className="flex items-end gap-3 mb-6" data-session-facts>
                <div className="flex flex-1 min-w-0 flex-wrap items-end gap-x-5 gap-y-2 text-sm text-foreground-secondary">
                  <div className="grid grid-flow-col auto-cols-auto items-end justify-between sm:justify-start gap-x-4 sm:gap-x-6 w-full">
                    {sole ? (
                      <>
                        <HiddenInput name="duration" value={sole.value} />
                        <Fact icon={clockMini}>
                          <span className="sr-only">{t.t("Duration")}:</span>
                          {sole.label}
                        </Fact>
                      </>
                    ) : (
                      data.durations.length > 1 && (
                        <Fact icon={clockMini} label={t.t("Duration")} labelFor="id_duration">
                          <FieldScope name="duration" required error={error("duration")}>
                            <Select
                              bare
                              defaultValue={values.duration}
                              className={inplaceLook("select")}
                              options={[{ value: "", label: "–" }, ...data.durations]}
                            />
                            <FieldError />
                          </FieldScope>
                        </Fact>
                      )
                    )}
                    <Fact
                      icon={usersMini}
                      label={t.tc("session capacity", "Seats")}
                      labelFor="id_participants_limit"
                    >
                      <FieldScope
                        name="participants_limit"
                        required={data.seats.required}
                        error={error("participants_limit")}
                      >
                        <Input
                          bare
                          inputMode="numeric"
                          pattern={"\\s*\\d+(\\s*[\\-–—−]\\s*\\d+)?\\s*"}
                          title={t.t("A number of seats, or a range like 3–6.")}
                          placeholder={data.seats.placeholder}
                          defaultValue={values.participants_limit}
                          className={inplaceLook("number")}
                        />
                        <FieldError />
                      </FieldScope>
                    </Fact>
                    <Fact label={t.t("Minimum age")} labelFor="id_min_age">
                      <FieldScope name="min_age" error={error("min_age")}>
                        <InplaceUnit unit="+">
                          <Input
                            bare
                            type="number"
                            min={0}
                            max={80}
                            defaultValue={values.min_age}
                            className={inplaceLook("number", true)}
                          />
                        </InplaceUnit>
                        <FieldError />
                      </FieldScope>
                    </Fact>
                  </div>
                </div>
              </div>
            </div>
            <div className="mb-6 min-w-0">
              <FieldScope
                name="cover_image"
                help={
                  data.cover.error
                    ? undefined
                    : t.t(
                        "1280×720 (16:9) works best. Cards and shared links show roughly the middle 60% of its height, so keep what matters inside the dashed frame. Max 8 MB. JPG, PNG, WebP, or AVIF.",
                      )
                }
                error={data.cover.error ?? undefined}
              >
                <Dropzone
                  label={t.t("Cover image")}
                  accept={COVER_ACCEPT}
                  initialUrl={data.cover.url ?? ""}
                  initialName={data.cover.name}
                  crop="card"
                  inplace
                  onPick={(picked) => setCoverCleared(picked.clear)}
                  t={t.t}
                />
                <FileHelp
                  designer={
                    <CoverDesignerLink
                      inputId="id_cover_image"
                      locale={t.locale}
                      crop="card"
                      t={t.t}
                    />
                  }
                />
              </FieldScope>
              {coverCleared && <HiddenInput name="cover_image-clear" value="on" />}
            </div>
          </div>
          <div className="mb-6">
            <h3
              className="text-sm font-semibold mb-2 text-foreground-secondary"
              data-morph="desc-label"
            >
              <Label bare htmlFor="id_description">
                {t.t("About this session")}
              </Label>
            </h3>
            <FieldScope name="description" required error={error("description")}>
              <div className="text-sm leading-5 text-foreground">
                <MarkdownTextarea
                  id="id_description"
                  name="description"
                  required
                  defaultValue={values.description}
                  placeholder={t.t(
                    "What awaits participants: what it is about, how it goes, what to expect.",
                  )}
                  invalid={errors.description.length > 0}
                  look={inplaceLook("textarea")}
                  published
                />
                <FieldError />
              </div>
            </FieldScope>
          </div>
          {(data.publicFields.length > 0 || data.tracks.length > 0) && (
            <div className="mb-6" data-session-fields>
              <div>
                {data.publicFields.map((field) => (
                  <DynamicField key={field.key} field={field} badge={false} listNames={false} />
                ))}
                {data.tracks.length > 0 && (
                  <fieldset
                    className="flex flex-col gap-y-1 mb-4"
                    aria-describedby={data.trackError ? "propose-track-error" : undefined}
                  >
                    <Legend bare className="text-sm font-medium text-foreground-secondary">
                      <span>
                        {t.t("Tracks")} <RequiredMark />
                      </span>
                    </Legend>
                    <div
                      className="mt-2 space-y-1"
                      aria-invalid={data.trackError ? true : undefined}
                    >
                      {data.tracks.map((track) => (
                        <label key={track.id} className="flex items-center cursor-pointer">
                          <Checkbox
                            bare
                            id={`id_track_${track.id}`}
                            name="track_pks[]"
                            value={track.id}
                            defaultChecked={track.checked}
                            className={`w-4 h-4 rounded border ${data.trackError ? "border-danger" : "border-border"} accent-primary focus:ring-1 focus:ring-offset-0`}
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
          )}
        </div>
      </div>
      {data.privateFields.length > 0 && (
        <section
          className="border-t border-border bg-proposal-surface dark:bg-black/25 px-6 py-4"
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
            <DynamicField key={field.key} field={field} badge={false} listNames={false} />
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
  useWriteInChips(content, props.step);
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
            viewer={props.shell.viewer}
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
                <Radio
                  bare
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
              <FieldScope
                name="contact_email"
                required
                help={t("We'll use this email to notify you about your proposal status.")}
                error={data.contactError ?? undefined}
              >
                <div>
                  <Label bare className="block text-sm font-medium text-foreground-secondary mb-1">
                    {t("Contact Email")}{" "}
                    <span className="text-danger" aria-hidden="true">
                      *
                    </span>
                    <span className="sr-only">{t("(required)")}</span>
                  </Label>
                  <Input
                    bare
                    type="email"
                    defaultValue={data.contactEmail}
                    className={`w-full px-4 py-2 text-sm rounded-lg border ${data.contactError ? "border-danger" : "border-border"} bg-bg-secondary text-foreground placeholder:text-foreground-muted focus:outline-none focus:ring-2 focus:ring-primary`}
                    placeholder={t("Email address for notifications about this proposal")}
                  />
                  <FieldError bare className="text-sm text-danger mt-1" />
                  <HelpText bare className="text-xs text-foreground-muted mt-1" />
                </div>
              </FieldScope>
              {data.fields.map((field) => (
                <DynamicField key={field.key} field={field} listNames={false} />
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
                    <CheckboxToggle
                      key={part.value}
                      id={`availability-${part.value}`}
                      name="availability[]"
                      value={part.value}
                      label={part.label}
                      defaultChecked={part.selected}
                    />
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
              <Button size="btn" fullWidthMobile={false}>
                {t("Submit Proposal")}
              </Button>
              <Button
                variant="secondary"
                size="btn"
                fullWidthMobile={false}
                formAction={`${parts}/review`}
                name="back"
                value="1"
                className="sm:order-first"
              >
                ← {t("Back")}
              </Button>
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
