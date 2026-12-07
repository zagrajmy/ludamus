import type { Event } from "@zagrajmy/core";
import { valuesOf } from "@zagrajmy/core/op";
import {
  assignments,
  createTrack,
  deleteTrack,
  listTracks,
  trackChoices,
  findTrack,
  updateTrack,
} from "@zagrajmy/core/panel/tracks";
import { Effect, Option } from "effect";

import { LinkButton } from "../client/effect-ui/kit/button.js";
import { CsrfField } from "../client/effect-ui/kit/form.js";
import {
  EmptyCard,
  InfoPopover,
  PillList,
  TableHead,
  TesseraTable,
} from "../client/effect-ui/kit/panel.js";
import { cx } from "../ui/cx.js";
import { mapPinOutline, plusOutline, userOutline } from "../ui/icons.js";
import { Confirm, ConfirmButton } from "./confirm.island.js";
import { actionRoute, formRoutes, loaded } from "./form.js";
import { redirect } from "./page.js";
import type { H, Kit, Route } from "./page.js";
import { panelPage, panelRoute } from "./panel.js";
import type { PanelContext } from "./panel.js";

const TRACKS = "/panel/event/:slug/tracks/";

const listOf = (panel: PanelContext) =>
  `/panel/event/${panel.event.slug}/tracks/`;

const NewTrack = (h: H, panel: PanelContext, { t }: Kit) =>
  LinkButton(h, {
    href: `${listOf(panel)}create/`,
    icon: plusOutline,
    text: t.t("New Track"),
  });

const CELL = "px-6 py-4 text-sm max-sm:col-span-2 max-sm:p-0";

const PILL =
  "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium";

type Track = Effect.Success<ReturnType<typeof listTracks>>[number];

const TrackRow = (h: H, panel: PanelContext, track: Track, { t }: Kit) => {
  const remove = `delete-track-${track.slug}`;

  return h.tr
    .attr("role", "row")
    .class(
      "hover:bg-bg-tertiary max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-start max-sm:gap-x-3 max-sm:gap-y-2 max-sm:p-4"
    )
    .children(
      h.td
        .attr("role", "cell")
        .class(
          "px-6 py-4 text-sm font-medium text-foreground max-sm:p-0 max-sm:text-base"
        )
        .children(track.name),
      h.td
        .attr("role", "cell")
        .class("px-6 py-4 whitespace-nowrap text-sm max-sm:p-0")
        .children(
          track.isPublic
            ? h.span
                .class(`${PILL} bg-success-bg text-success-text`)
                .children(t.t("Public"))
            : h.span
                .class(`${PILL} bg-warning-bg text-warning-text`)
                .children(t.t("Private"))
        ),
      h.td
        .attr("role", "cell")
        .class(cx(CELL, track.spaceNames.length === 0 && "max-sm:hidden"))
        .children(
          PillList(h, { icon: mapPinOutline, items: track.spaceNames, t })
        ),
      h.td
        .attr("role", "cell")
        .class(cx(CELL, track.managerNames.length === 0 && "max-sm:hidden"))
        .attr("data-ph-mask", "")
        .children(
          PillList(h, { icon: userOutline, items: track.managerNames, t })
        ),
      h.td
        .attr("role", "cell")
        .class(
          "px-6 py-4 whitespace-nowrap text-right text-sm font-medium max-sm:col-span-2 max-sm:p-0 max-sm:pt-1 max-sm:text-left"
        )
        .children(
          h.a
            .attrs({
              "data-row-action": "",
              href: `${listOf(panel)}${track.slug}/edit/`,
            })
            .class("text-primary hover:text-primary/80 mr-4")
            .children(t.t("Edit")),
          h.form
            .id(remove)
            .attrs({
              action: `${listOf(panel)}${track.slug}/delete/`,
              method: "post",
            })
            .class("hidden")
            .children(CsrfField(h, panel.csrfToken)),
          ConfirmButton(h, {
            class: "text-danger hover:text-danger/80",
            confirmLabel: t.t("Confirm"),
            form: remove,
            label: t.t("Delete"),
            message: t.t("Are you sure you want to delete this track?"),
          })
        )
    );
};

const list = panelRoute({
  method: "GET",
  nav: "tracks",
  path: TRACKS,
  respond: (panel) =>
    Effect.map(listTracks(panel.event), (tracks) =>
      panelPage(panel, panel.context.translator.t("Tracks"), (h, kit) => ({
        content: [
          tracks.length === 0
            ? EmptyCard(h, [
                h.p
                  .class("text-foreground-muted mb-4")
                  .children(
                    kit.t.t(
                      "No tracks yet. Add a track to organize proposals by thematic area."
                    )
                  ),
                NewTrack(h, panel, kit),
              ])
            : TesseraTable(h, {
                body: [
                  TableHead(
                    h,
                    [
                      { label: kit.t.tc("place", "Name") },
                      { label: kit.t.t("Visibility") },
                      { label: kit.t.t("Spaces") },
                      { label: kit.t.t("Organizers") },
                      { align: "right", label: kit.t.t("Actions") },
                    ],
                    { stacked: true }
                  ),
                  h.tbody
                    .attr("role", "rowgroup")
                    .class(
                      "bg-bg-secondary divide-y divide-border max-sm:block"
                    )
                    .children(
                      tracks.map((track) => TrackRow(h, panel, track, kit))
                    ),
                ],
                flush: true,
                stacked: true,
                tableClass: "max-sm:block",
              }),
          kit.mount({
            component: Confirm,
            from: "confirm",
            key: "page",
            name: "Confirm",
            props: { locale: kit.t.locale },
          }),
        ],
        header: {
          actions: NewTrack(h, panel, kit),
          adornment: InfoPopover(h, {
            body: kit.t.t(
              "Tracks let you group proposals by thematic area. Public tracks are shown to proposers in the submission wizard and their sessions appear on the event schedule; sessions in private tracks stay off it."
            ),
            title: kit.t.t("What are tracks?"),
          }),
          subtitle: [`${panel.event.name} · ${kit.t.t("Tracks")}`],
          title: kit.t.t("Tracks"),
        },
      }))
    ),
});

const options = (rows: readonly Readonly<{ id: number; name: string }>[]) =>
  rows.map((row) => ({ label: row.name, value: String(row.id) }));

const choicesOf = (event: Event) =>
  Effect.map(trackChoices(event), ({ managers, spaces }) => ({
    managerIds: options(managers),
    spaceIds: options(spaces),
  }));

const form = {
  cancel: listOf,
  nav: "tracks",
  show: ["name", "isPublic", "spaceIds", "managerIds"],
} as const;

export const trackRoutes: readonly Route[] = [
  list,
  ...formRoutes({
    ...form,
    load: (panel) =>
      Effect.map(choicesOf(panel.event), (choices) =>
        loaded({ choices, initial: valuesOf({ isPublic: true }) })
      ),
    op: createTrack,
    path: `${TRACKS}create/`,
    submit: "Create Track",
    title: "New Track",
  }),
  ...formRoutes({
    ...form,
    keys: ({ track }) => ({ trackSlug: track }),
    load: (panel, params) =>
      Effect.gen(function* loadTrack() {
        const track = yield* findTrack(panel.event, params.track);

        if (Option.isNone(track)) {
          return redirect(listOf(panel), [
            {
              level: "error",
              text: panel.context.translator.t("Track not found."),
            },
          ]);
        }

        return loaded({
          choices: yield* choicesOf(panel.event),
          initial: valuesOf({
            ...track.value,
            ...(yield* assignments(track.value.id)),
          }),
          subtitle: `${panel.event.name} · ${panel.context.translator.t("Tracks")} · ${track.value.name}`,
        });
      }),
    op: updateTrack,
    path: `${TRACKS}:track/edit/`,
    submit: "Save Changes",
    title: "Edit Track",
  }),
  actionRoute({
    back: listOf,
    keys: ({ track }) => ({ trackSlug: track }),
    nav: "tracks",
    op: deleteTrack,
    path: `${TRACKS}:track/delete/`,
  }),
];
