import { Link, router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { ListingFormValues } from "../../generated/ListingFormValues";
import type { ListingTagCategory } from "../../generated/ListingTagCategory";

import { Icon } from "../../components/Icon";
import { arrowLeftMini } from "../../components/icons";
import { MarkdownTextarea } from "../../components/MarkdownTextarea";
import { translator } from "../../i18n";
import { INPUT } from "../../layouts/Profile";
import { Shell, type ShellProps } from "../../layouts/Shell";
import { Button } from "../../tessera/Button";
import { TesseraCombobox } from "../../tessera/Combobox";
import { FieldError, FieldScope, HelpText } from "../../tessera/Field";
import { Dropzone, type Picked } from "../../tessera/FileInput";
import { HiddenInput, Input } from "../../tessera/Input";
import { Label, Legend } from "../../tessera/Label";
import { Radio } from "../../tessera/Radio";
import { Select } from "../../tessera/Select";

const LABEL = "block mb-1 text-sm font-medium text-foreground";
/** Django's `ListingForm`: the text fields a listing cannot go without. */
const MARKED = new Set<keyof ListingFormValues>(["title", "what"]);
const RADIO = "flex items-center gap-2 text-sm text-foreground";
const ERROR = "mt-1 text-sm text-danger";
const HELP = "mt-1 text-xs text-foreground-muted";

/** Django's `board/create.html` and `board/edit.html`. */
export default function Create({
  shell,
  contacts,
  tagCategories,
  hasContact,
  parties,
  openForDays,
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
  const { t, n } = translator(shell.locale);
  const errors = (usePage().props.errors ?? {}) as Record<string, string>;
  const [busy, setBusy] = useState(false);
  const [header, setHeader] = useState<Picked>({ file: null, clear: false });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const data = new FormData(form);
    if (submitter?.name) data.set(submitter.name, submitter.value);
    const payload: Record<string, string | string[] | File> = {};
    for (const [key, value] of data) {
      if (typeof value === "string" && key !== "tags") payload[key] = value;
    }
    // The picked tags post as one repeated field.
    payload.tags = data.getAll("tags").filter((tag): tag is string => typeof tag === "string");
    if (header.file) payload.header_image = header.file;
    else if (header.clear) payload["header_image-clear"] = "on";
    router.post(values?.action ?? "/board/create/", payload, {
      forceFormData: true,
      preserveState: true,
      preserveScroll: true,
      onStart: () => setBusy(true),
      onFinish: () => setBusy(false),
    });
  };
  const field = (key: string) => (key === "whenText" ? "when_text" : key);
  const initial = (key: keyof ListingFormValues) => {
    const value = values?.[key];
    return typeof value === "string" ? value : "";
  };
  const text = (key: keyof ListingFormValues, label: string, help?: string) => (
    <div>
      <FieldScope name={field(key)} error={errors[field(key)]} help={help}>
        <Label bare required={MARKED.has(key)} className={LABEL}>
          {label}
        </Label>
        <Input bare className={INPUT} defaultValue={initial(key)} maxLength={255} />
        <HelpText bare className={HELP} />
        <FieldError bare className={ERROR} />
      </FieldScope>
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
          <fieldset aria-describedby={errors.seeking ? "id_seeking_error" : undefined}>
            <Legend bare required className={LABEL}>
              {t("Looking for")}
            </Legend>
            <div className="flex flex-wrap gap-4">
              <label className={RADIO}>
                <Radio
                  bare
                  name="seeking"
                  value="players"
                  defaultChecked={values?.seeking === "players"}
                />
                {t("Players")}
              </label>
              <label className={RADIO}>
                <Radio bare name="seeking" value="gm" defaultChecked={values?.seeking === "gm"} />
                {t("GM")}
              </label>
            </div>
            <FieldScope name="seeking" error={errors.seeking}>
              <FieldError bare className={ERROR} />
            </FieldScope>
          </fieldset>
          {text("title", t("Title"))}
          {text(
            "what",
            t("What we'll do"),
            t("For example: a Mörk Borg campaign, or painting D&D minis."),
          )}
          <fieldset aria-describedby="id_when_help" className="flex flex-col gap-3">
            <Legend bare className={LABEL}>
              {t("When")}
            </Legend>
            <p id="id_when_help" className="-mt-1 text-sm text-foreground-secondary">
              {t("Required, drafts too: give a date and time, describe it in your words, or both.")}
            </p>
            <div>
              <FieldScope name="starts_at" error={errors.starts_at}>
                <Label bare className={LABEL}>
                  {t("Date and time")}
                </Label>
                <Input
                  bare
                  className={INPUT}
                  type="datetime-local"
                  defaultValue={values?.startsAt ?? ""}
                />
                <FieldError bare className={ERROR} />
              </FieldScope>
            </div>
            {text(
              "whenText",
              t("When, in your words"),
              t("For example: every other Friday evening, or to be agreed."),
            )}
          </fieldset>
          {text("medium", t("Format"), t("For example: online, or in person."))}
          {text(
            "place",
            t("Where"),
            t("For example: our Discord server, a café in Kraków, or my place."),
          )}
          <div>
            <FieldScope
              name="seats"
              error={errors.seats}
              help={t("Only informs; nobody is turned away when they fill up.")}
            >
              <Label bare className={LABEL}>
                {t("Seats")}
              </Label>
              <Input
                bare
                className={INPUT}
                type="number"
                defaultValue={values?.seats ?? ""}
                min={1}
                max={99}
              />
              <HelpText bare className={HELP} />
              <FieldError bare className={ERROR} />
            </FieldScope>
          </div>
          {contacts.length === 1 ? (
            // Django's `_sole_choice_input`: one channel is not a question, so the form answers it.
            <>
              <HiddenInput name="contact" value={contacts[0].value} />
              <FieldScope name="contact" error={errors.contact}>
                <FieldError bare className={ERROR} />
              </FieldScope>
            </>
          ) : (
            <fieldset aria-describedby={errors.contact ? "id_contact_error" : undefined}>
              <Legend bare required className={LABEL}>
                {t("Contact")}
              </Legend>
              <div className="flex flex-wrap gap-4">
                {contacts.map((choice) => (
                  <label key={choice.value} className={RADIO}>
                    <Radio
                      bare
                      name="contact"
                      value={choice.value}
                      defaultChecked={values?.contact === choice.value}
                    />
                    {choice.label}
                  </label>
                ))}
              </div>
              <p className={HELP}>
                {hasContact
                  ? t("Shown only to the people in the party you form.")
                  : t(
                      "Add your Discord username or an email address to your profile before you publish.",
                    )}
              </p>
              <FieldScope name="contact" error={errors.contact}>
                <FieldError bare className={ERROR} />
              </FieldScope>
            </fieldset>
          )}
          {parties.length > 0 && (
            <div>
              <FieldScope
                name="party"
                error={errors.party}
                help={t(
                  "Its members show on the listing. Otherwise the party you form stays private.",
                )}
              >
                <Label bare className={LABEL}>
                  {t("Your party")}
                </Label>
                <Select bare className={INPUT} defaultValue={values?.party ?? ""}>
                  <option value="">{t("Don't show a party")}</option>
                  {parties.map((party) => (
                    <option key={party.value} value={party.value}>
                      {party.label}
                    </option>
                  ))}
                </Select>
                <HelpText bare className={HELP} />
                <FieldError bare className={ERROR} />
              </FieldScope>
            </div>
          )}
          {tagCategories
            .filter((category) => category.options.length > 0)
            .map((category) => (
              <div key={category.slug}>
                <Label bare htmlFor={`listing-tags-${category.slug}`} className={LABEL}>
                  {category.name}
                </Label>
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
          <FieldScope name="tags" error={errors.tags}>
            <FieldError bare className={ERROR} />
          </FieldScope>
          <div>
            <FieldScope
              name="description"
              error={errors.description}
              help={t("Supports Markdown formatting.")}
            >
              <Label bare className={LABEL}>
                {t("Description")}
              </Label>
              <MarkdownTextarea
                id="id_description"
                name="description"
                defaultValue={values?.description ?? ""}
                rows={5}
              />
              <HelpText bare className={HELP} />
              <FieldError bare className={ERROR} />
            </FieldScope>
          </div>
          <div>
            <Label bare htmlFor="id_header_image" className={LABEL}>
              {t("Cover image")}
            </Label>
            <Dropzone
              id="id_header_image"
              name="header_image"
              label={t("Cover image")}
              accept="image/jpeg,image/png,image/webp,image/avif"
              initialUrl={values?.headerImageUrl ?? ""}
              initialName={values?.headerImageName ?? ""}
              error={errors.header_image}
              crop="top-and-bottom"
              onPick={setHeader}
              t={t}
            />
            <p className={HELP}>
              {t(
                "1920×1080 (16:9) works best. We crop the top and bottom, so keep the subject in the middle and leave text out. Max 8 MB. JPG, PNG, WebP, or AVIF.",
              )}
            </p>
          </div>
          {!values && (
            <p className="text-xs text-foreground-muted">
              {n(
                "Drafts stay private. A published listing closes after %(days)s day; you can reopen it.",
                "Drafts stay private. A published listing closes after %(days)s days; you can reopen it.",
                openForDays,
                { days: openForDays },
              )}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Link href={values?.cancelUrl ?? "/board/"} className="btn btn-ghost px-4 py-2 text-sm">
              {t("Cancel")}
            </Link>
            {values ? (
              <Button disabled={busy} fullWidthMobile={false}>
                {t("Save changes")}
              </Button>
            ) : (
              <>
                <Button
                  name="draft"
                  value="1"
                  variant="secondary"
                  disabled={busy}
                  fullWidthMobile={false}
                >
                  {t("Save draft")}
                </Button>
                <Button name="publish" value="1" disabled={busy} fullWidthMobile={false}>
                  {t("Publish listing")}
                </Button>
              </>
            )}
          </div>
        </form>
      </div>
    </Shell>
  );
}
