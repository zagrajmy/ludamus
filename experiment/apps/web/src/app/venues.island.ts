import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import { CsrfField } from "../client/effect-ui/kit/form.js";
import { Icon } from "../client/effect-ui/kit/icon.js";
import { DisclosureMenu } from "../client/effect-ui/kit/menu.js";
import { Locale, translator } from "../ui/i18n.js";
import {
  clipboardDocumentOutline,
  ellipsisHorizontalOutline,
  trashOutline,
} from "../ui/icons.js";
import { ConfirmButton } from "./confirm.island.js";
import { hydrator } from "./island.js";

export const ROW_ACTION =
  "icon-btn icon-btn-clear text-foreground-muted group-hover:text-foreground-secondary group-focus-within:text-foreground-secondary hover:text-foreground";

const ITEM =
  "flex w-full items-center px-4 py-2 text-sm text-foreground-secondary hover:bg-bg-tertiary";

const Toggled = UiSchema.TaggedEnum({ Toggled: { isOpen: Schema.Boolean } });

export const SpaceMenu = Html.component({
  message: Toggled,
  model: Schema.Struct({ isOpen: Schema.Boolean }),
  name: "SpaceMenu",
  props: Schema.Struct({
    base: Schema.String,
    canCopy: Schema.Boolean,
    csrfToken: Schema.String,
    id: Schema.Int,
    locale: Locale,
    name: Schema.String,
    undeletable: Schema.Boolean,
  }),
}).make({
  init: () => ({ isOpen: false }),
  update: { Toggled: ($, { isOpen }) => $.evolve({ isOpen }) },
  view: (h, { isOpen }) => {
    const { base, csrfToken, id } = h.props;
    const { t } = translator(h.props.locale);
    const deleteForm = `delete-space-${String(id)}`;

    return DisclosureMenu(h, {
      id: `space-menu-${String(id)}`,
      isOpen,
      onToggle: (open) => Toggled.Toggled({ isOpen: open }),
      panel: h.div
        .class(
          "absolute right-0 z-10 mt-2 w-44 rounded-lg border border-border bg-bg-secondary shadow-lg"
        )
        .children(
          h.form
            .attrs({
              action: `${base}${String(id)}/duplicate/`,
              method: "post",
            })
            .children(
              CsrfField(h, csrfToken),
              h.button
                .attr("type", "submit")
                .class(`${ITEM} rounded-t-lg`)
                .children(t("Duplicate"))
            ),
          h.props.canCopy &&
            h.a
              .attr("href", `${base}${String(id)}/do/copy`)
              .class(ITEM)
              .children(
                Icon(h, clipboardDocumentOutline, "mr-2 w-4 h-4"),
                t("Copy to event")
              ),
          h.hr.class("my-1"),
          h.props.undeletable
            ? h.p
                .class(
                  "flex items-center px-4 py-2 text-sm text-foreground-muted"
                )
                .children(
                  Icon(h, trashOutline, "mr-2 w-4 h-4 opacity-60"),
                  t("Has scheduled sessions")
                )
            : [
                h.form
                  .id(deleteForm)
                  .attrs({
                    action: `${base}${String(id)}/delete/`,
                    method: "post",
                  })
                  .children(CsrfField(h, csrfToken)),
                ConfirmButton(h, {
                  class:
                    "flex w-full items-center rounded-b-lg px-4 py-2 text-sm text-danger hover:bg-danger-bg",
                  confirmLabel: t("Confirm"),
                  form: deleteForm,
                  label: t("Delete"),
                  message: t("Delete this space and everything inside it?"),
                }),
              ]
        ),
      panelClass: "",
      trigger: Icon(h, ellipsisHorizontalOutline, "w-4 h-4"),
      triggerClass: ROW_ACTION,
      triggerLabel: t("More actions for %(name)s").replace(
        "%(name)s",
        h.props.name
      ),
    });
  },
});

export const islands = { SpaceMenu: hydrator(SpaceMenu) };
