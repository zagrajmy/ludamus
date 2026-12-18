import { Link, router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { ListingFormValues } from "../../generated/ListingFormValues";
import type { ListingTagCategory } from "../../generated/ListingTagCategory";

import { Icon } from "../../components/Icon";
import { arrowLeftMini } from "../../components/icons";
import { MarkdownTextarea } from "../../components/MarkdownTextarea";
import { RequiredMark } from "../../components/RequiredMark";
import { TesseraCombobox } from "../../components/TesseraCombobox";
import { translator } from "../../i18n";
import { INPUT } from "../../layouts/Profile";
import { Shell, type ShellProps } from "../../layouts/Shell";

const LABEL = "block mb-1 text-sm font-medium text-foreground";
/** Django's `ListingForm`: the text fields a listing cannot go without. */
const MARKED = new Set<keyof ListingFormValues>(["title", "what"]);
const RADIO = "flex items-center gap-2 text-sm text-foreground";

/** Django's `board/create.html` and `board/edit.html`, without the header image. */
export default function Create({
  shell,
  contacts,
  tagCategories,
  hasContact,
  parties,
  values,
}: {
  shell: ShellProps;
  contacts: Choice[];
  // The parties the author leads; empty hides the party field, as Django's form does.
  parties: Choice[];
  tagCategories: ListingTagCategory[];
  hasContact: boolean;
  openForDays: number;
  values: ListingFormValues | null;
}) {
  const { t } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string>;
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const data = new FormData(form);
    if (submitter?.name) data.set(submitter.name, submitter.value);
    // The picked tags post as one repeated field.
    router.post(
      values?.action ?? "/board/create/",
      { ...Object.fromEntries(data), tags: data.getAll("tags") },
      {
        preserveState: true,
        preserveScroll: true,
        onStart: () => setBusy(true),
        onFinish: () => setBusy(false),
      },
    );
  };
  const error = (key: string) =>
    errors[key] ? (
      <p id={`id_${key}_error`} className="mt-1 text-sm text-danger">
        {errors[key]}
      </p>
    ) : null;
  const described = (key: string) => (errors[key] ? `id_${key}_error` : undefined);
  const field = (key: string) => (key === "whenText" ? "when_text" : key);
  const initial = (key: keyof ListingFormValues) => {
    const value = values?.[key];
    return typeof value === "string" ? value : "";
  };
  const text = (key: keyof ListingFormValues, label: string, maxLength = 255) => (
    <div>
      <label htmlFor={`id_${field(key)}`} className={LABEL}>
        {label}
        {MARKED.has(key) && <RequiredMark t={t} />}
      </label>
      <input
        id={`id_${field(key)}`}
        name={field(key)}
        defaultValue={initial(key)}
        maxLength={maxLength}
        aria-invalid={errors[field(key)] ? true : undefined}
        aria-describedby={described(field(key))}
        className={INPUT}
      />
      {error(field(key))}
    </div>
  );
  return (
    <Shell shell={shell}>
      <div className="max-w-2xl w-full mx-auto">
        <Link
          href={values?.cancelUrl ?? "/board/"}
          className="inline-flex items-center gap-1 text-sm text-foreground-secondary hover:text-foreground"
        >
          <Icon icon={arrowLeftMini} className="size-4" />
          {t("Board")}
        </Link>
        <h1 className="mt-2 mb-6 text-2xl sm:text-3xl font-bold text-foreground">
          {values ? t("Edit listing") : t("Add listing")}
        </h1>
        <form onSubmit={submit} className="flex flex-col gap-5">
          <fieldset>
            <legend className={LABEL}>
              {t("Looking for")}
              <RequiredMark t={t} />
            </legend>
            <div className="flex flex-wrap gap-4">
              <label className={RADIO}>
                <input
                  type="radio"
                  name="seeking"
                  value="players"
                  defaultChecked={values?.seeking === "players"}
                />
                {t("Players")}
              </label>
              <label className={RADIO}>
                <input
                  type="radio"
                  name="seeking"
                  value="gm"
                  defaultChecked={values?.seeking === "gm"}
                />
                {t("GM")}
              </label>
            </div>
            {error("seeking")}
          </fieldset>
          {text("title", t("Title"))}
          {text("what", t("What we'll do"))}
          <fieldset aria-describedby="id_when_help" className="flex flex-col gap-3">
            <legend className={LABEL}>{t("When")}</legend>
            <p id="id_when_help" className="-mt-1 text-sm text-foreground-secondary">
              {t("Required, drafts too: give a date and time, describe it in your words, or both.")}
            </p>
            <div>
              <label htmlFor="id_starts_at" className={LABEL}>
                {t("Date and time")}
              </label>
              <input
                id="id_starts_at"
                name="starts_at"
                type="datetime-local"
                defaultValue={values?.startsAt ?? ""}
                aria-invalid={errors.starts_at ? true : undefined}
                aria-describedby={described("starts_at")}
                className={INPUT}
              />
              {error("starts_at")}
            </div>
            {text("whenText", t("When, in your words"))}
          </fieldset>
          {text("medium", t("Format"))}
          {text("place", t("Where"))}
          <div>
            <label htmlFor="id_seats" className={LABEL}>
              {t("Seats")}
            </label>
            <input
              id="id_seats"
              name="seats"
              type="number"
              defaultValue={values?.seats ?? ""}
              min={1}
              aria-invalid={errors.seats ? true : undefined}
              aria-describedby={described("seats")}
              className={INPUT}
            />
            {error("seats")}
          </div>
          <fieldset>
            <legend className={LABEL}>{t("How the party reaches you")}</legend>
            <div className="flex flex-wrap gap-4">
              {contacts.map((choice) => (
                <label key={choice.value} className={RADIO}>
                  <input
                    type="radio"
                    name="contact"
                    value={choice.value}
                    defaultChecked={
                      values
                        ? values.contact === choice.value
                        : contacts.length === 1 || choice.value === "email"
                    }
                  />
                  {choice.label}
                </label>
              ))}
            </div>
            {!hasContact && (
              <p className="mt-1 text-sm text-foreground-secondary">
                {t("Add a contact channel to your profile before publishing.")}
              </p>
            )}
            {error("contact")}
          </fieldset>
          {parties.length > 0 && (
            <div>
              <label htmlFor="id_party" className={LABEL}>
                {t("Your party")}
              </label>
              <select
                id="id_party"
                name="party"
                defaultValue={values?.party ?? ""}
                aria-invalid={errors.party ? true : undefined}
                aria-describedby={[described("party"), "id_party_help"].filter(Boolean).join(" ")}
                className={INPUT}
              >
                <option value="">{t("Don't show a party")}</option>
                {parties.map((party) => (
                  <option key={party.value} value={party.value}>
                    {party.label}
                  </option>
                ))}
              </select>
              <p id="id_party_help" className="mt-1 text-xs text-foreground-muted">
                {t("Its members show on the listing. Otherwise the party you form stays private.")}
              </p>
              {error("party")}
            </div>
          )}
          {tagCategories
            .filter((category) => category.options.length > 0)
            .map((category) => (
              <div key={category.slug}>
                <label htmlFor={`listing-tags-${category.slug}`} className={LABEL}>
                  {category.name}
                </label>
                <TesseraCombobox
                  id={`listing-tags-${category.slug}`}
                  name="tags"
                  options={category.options.map((option) => ({
                    ...option,
                    selected: values?.tags.includes(option.value) ?? false,
                  }))}
                  multiple
                  chips
                />
              </div>
            ))}
          {error("tags")}
          <div>
            <label htmlFor="id_description" className={LABEL}>
              {t("Description")}
            </label>
            <MarkdownTextarea
              id="id_description"
              name="description"
              defaultValue={values?.description ?? ""}
              rows={5}
              invalid={Boolean(errors.description)}
              describedBy={[described("description"), "id_description_help"]
                .filter(Boolean)
                .join(" ")}
            />
            <p id="id_description_help" className="mt-1 text-xs text-foreground-muted">
              {t("Supports Markdown formatting.")}
            </p>
            {error("description")}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Link href={values?.cancelUrl ?? "/board/"} className="btn btn-ghost px-4 py-2 text-sm">
              {t("Cancel")}
            </Link>
            {values ? (
              <button type="submit" disabled={busy} className="btn btn-primary px-4 py-2 text-sm">
                {t("Save changes")}
              </button>
            ) : (
              <>
                <button
                  type="submit"
                  name="draft"
                  value="1"
                  disabled={busy}
                  className="btn btn-secondary px-4 py-2 text-sm"
                >
                  {t("Save draft")}
                </button>
                <button
                  type="submit"
                  name="publish"
                  value="1"
                  disabled={busy}
                  className="btn btn-primary px-4 py-2 text-sm"
                >
                  {t("Publish listing")}
                </button>
              </>
            )}
          </div>
        </form>
      </div>
    </Shell>
  );
}
