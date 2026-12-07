import { Effect, Option, Schema } from "effect";
import type { Html } from "effect/ui/html";

import { cx } from "../../../ui/cx.js";
import type { Translator } from "../../../ui/i18n.js";
import { arrowUpTrayOutline, xMarkOutline } from "../../../ui/icons.js";
import { labelLook } from "./form.js";
import { Icon } from "./icon.js";

export const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/avif";

export type ShownImage = Option.Option<Readonly<{ name: string; url: string }>>;

export type DropzoneFit = "contain" | "cover";

const Preview = <M>(
  h: Html.H<M>,
  options: Readonly<{
    clear: M;
    fit: DropzoneFit;
    image: Readonly<{ name: string; url: string }>;
    t: Translator;
  }>
) =>
  h.div
    .attr("data-dropzone-selected", "")
    .class(
      "pointer-events-none absolute -inset-px z-10 block rounded-[inherit] overflow-hidden"
    )
    .children(
      h.img
        .attrs({
          alt: "",
          "data-dropzone-preview": "",
          height: "400",
          src: options.image.url,
          width: "800",
        })
        .class(
          cx(
            "absolute inset-0 w-full h-full",
            options.fit === "cover" ? "object-cover" : "object-contain p-4"
          )
        ),
      h.div
        .class(
          "absolute inset-x-0 bottom-0 flex items-baseline justify-between gap-3 pt-28 pb-2 px-3 scrim-t"
        )
        .children(
          h.p
            .attr("data-dropzone-name", "")
            .class("min-w-0 truncate text-sm font-medium text-white")
            .children(options.image.name)
        ),
      options.fit === "cover" &&
        h.div
          .attrs({ "aria-hidden": "true", "data-dropzone-safe-zone": "" })
          .class(
            "pointer-events-none absolute inset-y-[36%] rounded-sm border border-dashed border-white/70 drop-shadow-[0_0_1px_rgba(0,0,0,0.7)] inset-x-[2%]"
          ),
      h.button
        .attrs({
          "aria-label": options.t.t("Remove image"),
          "data-dropzone-clear": "",
          type: "button",
        })
        .class(
          "pointer-events-auto absolute top-2 right-2 p-1.5 rounded-md text-white hover:bg-white/15 transition-colors shrink-0"
        )
        .on("click", options.clear)
        .children(Icon(h, xMarkOutline, "w-4 h-4"))
    );

export const ImageDropzone = <M>(
  h: Html.H<M>,
  options: Readonly<{
    accept: string;
    clear: M;
    errors: readonly string[];
    fit: DropzoneFit;
    help: string;
    id: string;
    label: string;
    name: string;
    picked: M;
    shown: ShownImage;
    t: Translator;
  }>
) => {
  const { errors, shown, t } = options;
  const state = Option.isSome(shown) ? "image" : "empty";

  return h.div.class("flex flex-col gap-y-0.5 not-last:mb-4").children(
    h.label
      .attr("for", options.id)
      .class(`${labelLook} mb-1`)
      .children(options.label),
    h.label
      .attrs({
        "data-dropzone": "",
        "data-state": state,
        for: options.id,
      })
      .class(
        "group relative flex flex-col w-full items-center justify-center cursor-pointer overflow-hidden has-[input[aria-invalid=true]]:border-danger min-h-44 sm:min-h-48 px-4 py-6 bg-bg-tertiary border border-border rounded-lg transition-colors hover:bg-bg-secondary hover:border-primary/40 data-[state=image]:min-h-0 data-[state=image]:aspect-video"
      )
      .children(
        h.input
          .id(options.id)
          .attrs({
            accept: options.accept,
            "aria-describedby": `${options.id}_help`,
            "aria-invalid": errors.length > 0 ? ("true" as const) : undefined,
            "aria-label": options.label,
            "data-dropzone-input": "",
            name: options.name,
            type: "file",
          })
          .class("absolute inset-0 w-full h-full opacity-0 cursor-pointer")
          .on("change", options.picked),
        h.div
          .attr("data-dropzone-empty", "")
          .class(
            cx(
              "pointer-events-none flex-col items-center text-center",
              state === "empty" ? "flex" : "hidden"
            )
          )
          .children(
            h.span
              .class(
                "mb-3 inline-flex items-center justify-center w-11 h-11 rounded-full bg-bg-secondary text-foreground-secondary border border-border"
              )
              .children(Icon(h, arrowUpTrayOutline, "w-5 h-5")),
            h.p
              .class("text-sm text-foreground")
              .children(
                h.span
                  .class("font-semibold text-primary")
                  .children(t.t("Click to upload")),
                " ",
                h.span
                  .class("text-foreground-secondary")
                  .children(t.t("or drag and drop"))
              ),
            errors
              .slice(0, 1)
              .map((error) =>
                h.p
                  .key(error)
                  .attr("data-dropzone-error", "")
                  .class("mt-2 text-sm font-medium text-danger")
                  .children(error)
              )
          ),
        Option.match(shown, {
          onNone: () => false,
          onSome: (image) =>
            Preview(h, { clear: options.clear, fit: options.fit, image, t }),
        })
      ),
    h.p
      .id(`${options.id}_help`)
      .class("text-xs mt-1 text-foreground-muted")
      .children(options.help)
  );
};

export class ImageUnreadable extends Schema.TaggedError<
  ImageUnreadable,
  { readonly brand: unique symbol }
>()("ImageUnreadable", {
  reason: Schema.Literals(["NoFilePicked", "UnreadableFile"]),
}) {}

export const readPickedImage = (inputId: string) =>
  Effect.callback<
    Readonly<{ dataUrl: string; name: string; previewUrl: string }>,
    ImageUnreadable
  >((resume) => {
    const file = document.querySelector<HTMLInputElement>(`#${inputId}`)
      ?.files?.[0];

    if (file === undefined) {
      resume(Effect.fail(new ImageUnreadable({ reason: "NoFilePicked" })));

      return;
    }

    const reader = new FileReader();

    reader.addEventListener("load", () => {
      resume(
        Schema.decodeUnknownEffect(Schema.String)(reader.result).pipe(
          Effect.map((dataUrl) => ({
            dataUrl,
            name: file.name,
            previewUrl: URL.createObjectURL(file),
          })),
          Effect.mapError(
            () => new ImageUnreadable({ reason: "UnreadableFile" })
          )
        )
      );
    });

    reader.addEventListener("error", () => {
      resume(Effect.fail(new ImageUnreadable({ reason: "UnreadableFile" })));
    });

    reader.readAsDataURL(file);
  });
