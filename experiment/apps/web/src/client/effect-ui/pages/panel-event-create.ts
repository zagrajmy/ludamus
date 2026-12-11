import { Option } from "effect";
import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import type { EventCreateFlags } from "../../panel/event-create/flags.js";
import type { PanelPageView } from "./panel-view.js";

const inputLook =
  "w-full border border-border rounded-lg px-4 py-2 focus:outline-none focus:ring-2 focus:ring-primary";

const labelLook = "block text-sm font-medium text-foreground-secondary mb-1";

const helpLook = "mt-1 text-xs text-foreground-muted";

const Field = <M>(
  h: Html.H<M>,
  options: Readonly<{
    control: (described: string | undefined) => View.Input<M>;
    help: Option.Option<string>;
    id: string;
    label: string;
  }>
) => {
  const helpId = `${options.id}_helptext`;

  return h.div.children(
    h.label.attr("for", options.id).class(labelLook).children(options.label),
    options.control(Option.isSome(options.help) ? helpId : undefined),
    Option.match(options.help, {
      onNone: () => null,
      onSome: (help) => h.p.id(helpId).class(helpLook).children(help),
    })
  );
};

const TextInput = <M>(
  h: Html.H<M>,
  options: Readonly<{
    described: string | undefined;
    id: string;
    maxLength: number;
    name: string;
    required: boolean;
  }>
) =>
  h.input
    .id(options.id)
    .attrs({
      "aria-describedby": options.described,
      maxlength: String(options.maxLength),
      name: options.name,
      type: "text",
    })
    .attr("required", options.required ? "" : undefined)
    .class(inputLook);

const DateTimeInput = <M>(h: Html.H<M>, name: string) =>
  h.input
    .id(`id_${name}`)
    .attrs({ name, required: "", type: "datetime-local" })
    .class(inputLook);

const BasedOnField = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: EventCreateFlags; t: Translator }>
) => {
  const { flags, t } = options;
  const selected = Option.getOrNull(flags.latestId);

  return Field(h, {
    control: (described) =>
      h.select
        .id("id_based_on")
        .attrs({ "aria-describedby": described, name: "based_on" })
        .class(inputLook)
        .children(
          h.option
            .key("none")
            .attrs({ value: "" })
            .children(t.t("No event, start empty")),
          flags.events.map((event) =>
            h.option
              .key(String(event.id))
              .attrs({ value: String(event.id) })
              .attr("selected", event.id === selected ? "" : undefined)
              .children(event.name)
          )
        ),
    help: Option.some(
      t.t(
        "Copies its venues, tracks with their managers, session and personal-data fields, categories, enrollment and discount rules, and settings. Dates move with the new start, proposal windows included. Sessions are not copied."
      )
    ),
    id: "id_based_on",
    label: t.t("Based on"),
  });
};

export const eventCreateView = <M>(
  h: Html.H<M>,
  options: Readonly<{ flags: EventCreateFlags; t: Translator }>
): PanelPageView<M> => {
  const { flags, t } = options;
  const hasEvents = flags.events.length > 0;

  return {
    content: [
      h.div.class("panel-bleed").children(
        h.div.class("card card-body max-w-xl").children(
          hasEvents
            ? null
            : h.p
                .class("mb-4 text-sm text-foreground-muted")
                .children(
                  t.t(
                    "This sphere has no events yet. Create the first one to open the panel."
                  )
                ),
          h.form
            .attrs({ action: "", method: "post" })
            .attr("data-submit-once", "")
            .class("space-y-4")
            .children(
              Field(h, {
                control: (described) =>
                  TextInput(h, {
                    described,
                    id: "id_name",
                    maxLength: 255,
                    name: "name",
                    required: true,
                  }),
                help: Option.none(),
                id: "id_name",
                label: t.tc("place", "Name"),
              }),
              Field(h, {
                control: (described) =>
                  TextInput(h, {
                    described,
                    id: "id_slug",
                    maxLength: 50,
                    name: "slug",
                    required: false,
                  }),
                help: Option.some(
                  t.t(
                    "Part of the event's address. Leave empty to derive it from the name."
                  )
                ),
                id: "id_slug",
                label: t.t("Slug"),
              }),
              h.div
                .class(
                  "grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-x-3 gap-y-4"
                )
                .children(
                  Field(h, {
                    control: () => DateTimeInput(h, "start_time"),
                    help: Option.none(),
                    id: "id_start_time",
                    label: t.t("Start time"),
                  }),
                  Field(h, {
                    control: () => DateTimeInput(h, "end_time"),
                    help: Option.none(),
                    id: "id_end_time",
                    label: t.t("End time"),
                  })
                ),
              hasEvents ? BasedOnField(h, { flags, t }) : null,
              h.div
                .class("flex justify-end gap-2 border-t border-border pt-4")
                .children(
                  h.button
                    .attr("type", "submit")
                    .class("btn btn-primary px-4 py-2 text-sm")
                    .children(t.t("Create event"))
                )
            )
        )
      ),
    ],
    header: { subtitle: [], title: t.t("New event") },
  };
};
