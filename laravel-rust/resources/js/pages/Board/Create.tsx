import { Link, router, usePage } from "@inertiajs/react";
import { type FormEvent, useState } from "react";

import type { Choice } from "../../generated/Choice";
import type { ListingFormValues } from "../../generated/ListingFormValues";
import type { ListingTagCategory } from "../../generated/ListingTagCategory";

import { Icon } from "../../components/Icon";
import { arrowLeftOutline } from "../../components/icons";
import { MarkdownTextarea } from "../../components/MarkdownTextarea";
import { translator } from "../../i18n";
import { HEADER_TITLE, Shell, type ShellProps } from "../../layouts/Shell";
import { Button } from "../../tessera/Button";
import { TesseraCombobox } from "../../tessera/Combobox";
import { Field, FieldError, FieldScope } from "../../tessera/Field";
import { FileField, type Picked } from "../../tessera/FileInput";
import { Input } from "../../tessera/Input";
import { Label } from "../../tessera/Label";
import { ChoiceField } from "../../tessera/Radio";
import { Select } from "../../tessera/Select";

/** Django's `board/_form.html` names the "When" group and the tag pickers by hand. */
const OWN_LABEL = "text-sm font-medium text-foreground-primary";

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
  const initial = (key: keyof ListingFormValues) => {
    const value = values?.[key];
    return typeof value === "string" ? value : "";
  };
  const text = (
    key: keyof ListingFormValues,
    name: string,
    label: string,
    { help, required = false }: { help?: string; required?: boolean } = {},
  ) => (
    <Field name={name} label={label} help={help} required={required} error={errors[name]}>
      <Input defaultValue={initial(key)} maxLength={255} />
    </Field>
  );
  const cancelUrl = values?.cancelUrl ?? "/board/";
  return (
    <Shell
      shell={shell}
      header={
        <>
          {!values && (
            <Link
              href="/board/"
              className="inline-flex items-center gap-1 mb-4 text-sm text-foreground-muted hover:text-foreground-secondary"
            >
              <Icon icon={arrowLeftOutline} className="w-3.5 h-3.5" />
              {t("Board")}
            </Link>
          )}
          <h1 className={HEADER_TITLE}>{values ? t("Edit listing") : t("Add listing")}</h1>
        </>
      }
    >
      <div className="w-full max-w-3xl mx-auto">
        <div className="card">
          <div className="card-body">
            <form onSubmit={submit} className="flex flex-col">
              <ChoiceField
                type="radio"
                toggle
                name="seeking"
                label={t("Looking for")}
                required
                options={[
                  { value: "players", label: t("Players") },
                  { value: "gm", label: t("GM") },
                ]}
                checked={values?.seeking ? [values.seeking] : []}
                error={errors.seeking}
              />
              {text("title", "title", t("Title"), { required: true })}
              {text("what", "what", t("What we'll do"), {
                help: t("For example: a Mörk Borg campaign, or painting D&D minis."),
                required: true,
              })}
              <fieldset className="mb-4" aria-describedby="listing-when-help">
                <legend className={OWN_LABEL}>{t("When")}</legend>
                <p id="listing-when-help" className="mb-3 text-xs text-foreground-muted">
                  {t(
                    "Required, drafts too: give a date and time, describe it in your words, or both.",
                  )}
                </p>
                <div className="grid gap-x-4 md:grid-cols-2">
                  <Field name="starts_at" label={t("Date and time")} error={errors.starts_at}>
                    <Input type="datetime-local" defaultValue={values?.startsAt ?? ""} />
                  </Field>
                  {text("whenText", "when_text", t("When, in your words"), {
                    help: t("For example: every other Friday evening, or to be agreed."),
                  })}
                </div>
              </fieldset>
              <div className="grid gap-x-4 md:grid-cols-2">
                {text("medium", "medium", t("Format"), {
                  help: t("For example: online, or in person."),
                })}
                {text("place", "place", t("Where"), {
                  help: t("For example: our Discord server, a café in Kraków, or my place."),
                })}
              </div>
              <Field
                name="seats"
                label={t("Seats")}
                help={t("Only informs; nobody is turned away when they fill up.")}
                error={errors.seats}
              >
                <Input type="number" defaultValue={values?.seats ?? ""} min={1} max={99} />
              </Field>
              <ChoiceField
                type="radio"
                name="contact"
                label={t("Contact")}
                required
                options={contacts}
                checked={values?.contact ? [values.contact] : []}
                help={
                  hasContact
                    ? t("Shown only to the people in the party you form.")
                    : t(
                        "Add your Discord username or an email address to your profile before you publish.",
                      )
                }
                error={errors.contact}
              />
              {parties.length > 0 && (
                <Field
                  name="party"
                  label={t("Your party")}
                  help={t(
                    "Its members show on the listing. Otherwise the party you form stays private.",
                  )}
                  error={errors.party}
                >
                  <Select defaultValue={values?.party ?? ""}>
                    <option value="">{t("Don't show a party")}</option>
                    {parties.map((party) => (
                      <option key={party.value} value={party.value}>
                        {party.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              {tagCategories
                .filter((category) => category.options.length > 0)
                .map((category) => (
                  <div key={category.slug} className="mb-4">
                    <Label
                      bare
                      htmlFor={`listing-tags-${category.slug}`}
                      className={`block mb-1.5 ${OWN_LABEL}`}
                    >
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
              <FieldScope name="tags" id="listing-tags" error={errors.tags}>
                <FieldError bare className="mb-4 text-sm text-danger" />
              </FieldScope>
              <Field
                name="description"
                label={t("Description")}
                help={t("Supports Markdown formatting.")}
                error={errors.description}
              >
                <MarkdownTextarea defaultValue={values?.description ?? ""} rows={5} />
              </Field>
              <FileField
                name="header_image"
                label={t("Cover image")}
                help={t(
                  "1920×1080 (16:9) works best. We crop the top and bottom, so keep the subject in the middle and leave text out. Max 8 MB. JPG, PNG, WebP, or AVIF.",
                )}
                error={errors.header_image}
                accept="image/jpeg,image/png,image/webp,image/avif"
                initialUrl={values?.headerImageUrl ?? ""}
                initialName={values?.headerImageName ?? ""}
                crop="top-and-bottom"
                onPick={setHeader}
              />
              <div className="mt-2 flex flex-col gap-3 border-t border-border pt-4 md:flex-row md:items-center md:justify-between">
                {values ? (
                  <div className="flex max-md:flex-col gap-2 md:ml-auto">
                    <Button href={cancelUrl} visit variant="secondary">
                      {t("Cancel")}
                    </Button>
                    <Button disabled={busy}>{t("Save changes")}</Button>
                  </div>
                ) : (
                  <>
                    <p className="text-xs text-foreground-muted">
                      {n(
                        "Drafts stay private. A published listing closes after %(days)s day; you can reopen it.",
                        "Drafts stay private. A published listing closes after %(days)s days; you can reopen it.",
                        openForDays,
                        { days: openForDays },
                      )}
                    </p>
                    <div className="flex max-md:flex-col gap-2 md:justify-end">
                      <Button href={cancelUrl} visit variant="secondary">
                        {t("Cancel")}
                      </Button>
                      <Button name="draft" value="1" variant="secondary" disabled={busy}>
                        {t("Save draft")}
                      </Button>
                      <Button name="publish" value="1" disabled={busy}>
                        {t("Publish listing")}
                      </Button>
                    </div>
                  </>
                )}
              </div>
            </form>
          </div>
        </div>
      </div>
    </Shell>
  );
}
