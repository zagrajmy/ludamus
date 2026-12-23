import type { ChangeEvent, KeyboardEvent, ReactNode } from "react";

import { Icon } from "../components/Icon";
import { photoMini, trashMini } from "../components/icons";
import { useT } from "../i18n";
import { DialogCloseButton, Pressable } from "./Button";
import { FieldError, FieldScope } from "./Field";
import { errorId } from "./field-context";
import { type Picked, usePick } from "./FileInput";
import { Label } from "./Label";
import { Textarea } from "./Textarea";

/** Enter submits the form, as in a text input. */
const submitOnEnter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
  // An Enter that picks an input method's candidate is not a submit.
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
  event.preventDefault();
  event.currentTarget.form?.requestSubmit();
};

/** Pasted line breaks become spaces. */
const keepOneLine = (event: ChangeEvent<HTMLTextAreaElement>) => {
  const field = event.currentTarget;
  if (!/[\r\n]/u.test(field.value)) return;
  const caret = field.selectionStart;
  field.value = field.value.replaceAll(/[\r\n]/gu, " ");
  field.setSelectionRange(caret, caret);
};

type TitleField = { name: string; label: string; value: string; error?: string | undefined };
type CoverField = {
  name: string;
  label: string;
  accept: string;
  url: string;
  fileName: string;
  error?: string | undefined;
  onPick: (picked: Picked) => void;
};

/**
 * Django's `{% tessera_cover_heading_field %}` (`components/cover-heading-field.html`): the
 * session cover's heading with its two parts editable. The picture is the dropzone and the title
 * printed on it is the text field, so what is edited is what is read, in the same place.
 *
 * NOTE: the title is a sibling of the dropzone's label, not inside it, or a click on the title
 * would open the file picker. The file input is native for the reasons `Dropzone` gives.
 */
export function CoverHeadingField({
  title,
  cover,
  dialogId,
  autoFocus,
  designer,
}: {
  title: TitleField;
  cover: CoverField;
  /** The dialog the close button on the cover closes; none on a page. */
  dialogId?: string | undefined;
  autoFocus: boolean;
  designer: ReactNode;
}) {
  const { t } = useT();
  const coverId = `id_${cover.name}`;
  const pick = usePick({
    accept: cover.accept,
    initialUrl: cover.url,
    initialName: cover.fileName,
    error: cover.error,
    onPick: cover.onPick,
  });
  const invalid = pick.serverError !== undefined;
  return (
    <FieldScope name={title.name} error={title.error}>
      <div
        className="relative mx-1 mt-1 flex shrink-0 flex-col justify-end cover-hero"
        data-cover=""
      >
        <label
          htmlFor={coverId}
          data-dropzone=""
          data-state={pick.state}
          className="group/cover peer/cover absolute inset-0 cursor-pointer overflow-hidden rounded-xl border border-dashed border-warm-400 bg-bg-tertiary dark:border-neutral-600 data-[state=image]:border-0 data-[state=image]:bg-transparent has-[input[aria-invalid=true]]:border-danger has-[[data-dropzone-input]:focus-visible]:ring-2 has-[[data-dropzone-input]:focus-visible]:ring-primary"
        >
          <input
            ref={pick.input}
            type="file"
            id={coverId}
            name={cover.name}
            data-dropzone-input=""
            aria-label={cover.label}
            aria-invalid={invalid}
            aria-describedby={invalid ? errorId(coverId) : undefined}
            accept={cover.accept}
            onChange={pick.onChange}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
          <img
            data-dropzone-preview=""
            src={pick.src || undefined}
            alt=""
            width={640}
            height={360}
            className="pointer-events-none absolute inset-0 hidden size-full bg-neutral-800 object-cover group-data-[state=image]/cover:block"
            data-morph="cover"
            data-cover-image=""
          />
          <span className="pointer-events-none absolute top-3 left-3 right-14 flex items-center gap-2 text-sm font-medium">
            <span className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-border bg-bg-secondary px-3 text-foreground group-data-[state=image]/cover:border-transparent group-data-[state=image]/cover:bg-black/60 group-data-[state=image]/cover:text-white">
              <Icon icon={photoMini} className="w-4 h-4" />
              {pick.state === "empty" ? t("Add a cover") : t("Change cover")}
            </span>
            {pick.state !== "empty" && (
              <Pressable
                data-dropzone-clear=""
                onClick={pick.clear}
                aria-label={t("Remove image")}
                className="pointer-events-auto inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-bg-secondary text-foreground group-data-[state=image]/cover:border-transparent group-data-[state=image]/cover:bg-black/60 group-data-[state=image]/cover:text-white [&_svg]:pointer-events-none"
              >
                <Icon icon={trashMini} className="w-4 h-4" />
              </Pressable>
            )}
            {/* Only a file with no preview is told by its name. */}
            {pick.state === "file" && (
              <span className="flex min-w-0 gap-2 text-foreground">
                <span data-dropzone-name="" className="truncate">
                  {pick.name}
                </span>
                <span data-dropzone-size="" className="shrink-0 font-normal text-foreground-muted">
                  {pick.size}
                </span>
              </span>
            )}
          </span>
        </label>
        <div
          className="pointer-events-none relative rounded-b-xl px-2.5 pt-19.5 pb-2.5 text-foreground peer-data-[state=image]/cover:scrim-title peer-data-[state=image]/cover:text-white"
          data-morph="scrim"
        >
          <Label visuallyHidden>{title.label}</Label>
          {/* The box leaves out the field's own padding, so the text stands where the heading's does.
              text-3xl! outranks the 16px a phone gives every field. */}
          <Textarea
            bare
            rows={1}
            defaultValue={title.value}
            autoFocus={autoFocus}
            onKeyDown={submitOnEnter}
            onChange={keepOneLine}
            data-morph="cover-title"
            className="pointer-events-auto block w-full resize-none field-sizing-content rounded-md border-0 bg-transparent px-1.5 py-0.5 text-3xl! font-bold leading-tight tracking-tight text-inherit wrap-anywhere text-pretty not-focus:outline-1 not-focus:outline-dashed not-focus:outline-current/60 focus:outline-none aria-invalid:outline-danger"
          />
        </div>
        {dialogId !== undefined && (
          <div
            className="absolute top-1 right-1 size-11 peer-data-[state=empty]/cover:[&_button]:text-foreground peer-data-[state=file]/cover:[&_button]:text-foreground"
            data-morph="close"
          >
            <DialogCloseButton dialogId={dialogId} onCover />
          </div>
        )}
      </div>
      <div className="px-6">
        <FieldError look="legacy" />
        {invalid && (
          <p id={errorId(coverId)} data-dropzone-error="" className="mt-1 text-sm text-danger">
            {pick.serverError}
          </p>
        )}
        {/* Not the dropzone's hint: that one explains its crop guide, and here the crop is what shows. */}
        <p className="mt-1 text-xs text-foreground-muted">
          {t(
            "1280×720 (16:9) works best. Cards and shared links show about this much of it. Max 8 MB. JPG, PNG, WebP, or AVIF.",
          )}{" "}
          {designer}
        </p>
      </div>
    </FieldScope>
  );
}
