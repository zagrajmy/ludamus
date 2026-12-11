import { Option, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import { Locale, translator } from "../../../ui/i18n.js";
import { documentTextOutline } from "../../../ui/icons.js";
import type { PanelCurrentEvent } from "../../panel/chrome.js";
import { eventPath } from "../../panel/chrome.js";
import { TimetableFlags } from "../../panel/timetable/flags.js";
import type {
  TimetableSession,
  UnassignedSession,
} from "../../panel/timetable/flags.js";
import { LinkButton } from "../kit/button.js";
import { TabShell } from "../kit/tabs.js";
import { IslandSlot } from "../shell/islands.js";
import type { PanelPageView } from "./panel-view.js";

export const timetableTabs = (slug: string, t: Translator) => [
  {
    active: true,
    href: eventPath(slug, "timetable/"),
    key: "timetable",
    label: t.t("Schedule"),
  },
  {
    active: false,
    href: eventPath(slug, "timetable/log/"),
    key: "log",
    label: t.t("Activity Log"),
  },
  {
    active: false,
    href: eventPath(slug, "timetable/overview/"),
    key: "overview",
    label: t.t("Organizer Overview"),
  },
  {
    active: false,
    href: eventPath(slug, "timetable/problems/"),
    key: "problems",
    label: t.t("Problems"),
  },
  {
    active: false,
    href: eventPath(slug, "timetable/confirmations/"),
    key: "confirmations",
    label: t.t("Confirmations"),
  },
];

export const timetableView = <M>(
  h: Html.H<M>,
  options: Readonly<{ event: PanelCurrentEvent; t: Translator }>
): PanelPageView<M> => {
  const { event, t } = options;

  return {
    content: [
      TabShell(h, {
        body: [IslandSlot(h, "timetable")],
        tabs: timetableTabs(event.slug, t),
      }),
    ],
    header: {
      subtitle: [`${event.name} · ${t.t("Schedule")}`],
      title: t.t("Schedule"),
    },
  };
};

export const TimetableMessage = UiSchema.TaggedEnum({
  ChangedSearch: { value: Schema.String },
  SelectedSession: { id: Schema.Int },
});

export const TimetableProps = Schema.Struct({
  ...TimetableFlags.fields,
  locale: Locale,
});

const SessionDetail = <M>(
  h: Html.H<M>,
  options: Readonly<{
    eventSlug: string;
    session: Option.Option<TimetableSession>;
    t: Translator;
  }>
) =>
  Option.match(options.session, {
    onNone: () =>
      h.p
        .class("text-sm text-foreground-muted")
        .children(options.t.t("Select a session to see its details.")),
    onSome: (session) =>
      h.div
        .id("left-pane")
        .class("space-y-3")
        .children(
          h.h3
            .class("text-base font-semibold text-foreground")
            .children(session.title),
          h.div
            .class("space-y-1")
            .children(
              session.facilitators.length === 0
                ? h.div
                    .class("text-sm text-foreground-muted")
                    .children(options.t.t("No facilitator"))
                : session.facilitators.map((name) =>
                    h.div
                      .key(name)
                      .class("text-sm text-foreground")
                      .children(name)
                  )
            ),
          h.div.class("mb-3").children(
            LinkButton(h, {
              href: eventPath(options.eventSlug, `proposals/${session.id}/`),
              icon: documentTextOutline,
              size: "sm",
              text: options.t.t("View proposal"),
              variant: "secondary",
            })
          ),
          h.p
            .class("text-sm text-foreground-muted")
            .children(`${session.room} · ${session.timeLabel}`)
        ),
  });

const UnassignedCard = <M>(
  h: Html.H<M>,
  session: UnassignedSession,
  t: Translator
) =>
  h.li.key(String(session.id)).children(
    h.button
      .attrs({
        "data-duration": String(session.durationMinutes),
        "data-participants-limit": String(session.participantsLimit),
        "data-session-pk": String(session.id),
        type: "button",
      })
      .class(
        "card p-3 cursor-pointer transition block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      )
      .children(
        h.span
          .class("block text-sm font-medium text-foreground truncate")
          .children(session.title),
        h.span
          .class("block text-xs text-foreground-secondary truncate")
          .children(session.facilitatorName),
        h.span
          .class("flex items-center gap-2 mt-1")
          .children(
            h.span
              .class("text-xs text-foreground-muted")
              .children(`${session.durationMinutes} min`),
            session.participantsLimit > 0 && [
              h.span.class("text-xs text-neutral-400").children("·"),
              h.span
                .class("text-xs text-foreground-muted")
                .children(
                  t.n(
                    "%(counter)s seat",
                    "%(counter)s seats",
                    session.participantsLimit,
                    { counter: session.participantsLimit }
                  )
                ),
            ],
            session.categoryName !== "" && [
              h.span.class("text-xs text-neutral-400").children("·"),
              h.span
                .class("text-xs text-foreground-muted")
                .children(session.categoryName),
            ]
          )
      )
  );

const BrowsePane = <M>(
  h: Html.H<M>,
  options: Readonly<{
    hasMore: boolean;
    onSearch: (value: string) => M;
    search: string;
    sessions: readonly UnassignedSession[];
    t: Translator;
  }>
) => {
  const { t } = options;
  const needle = options.search.trim().toLowerCase();

  const shown = options.sessions.filter(
    (session) =>
      needle === "" ||
      session.title.toLowerCase().includes(needle) ||
      session.facilitatorName.toLowerCase().includes(needle)
  );

  return h.div.class("card p-3 flex flex-col gap-2").children(
    h.div
      .class("font-medium text-sm text-foreground-secondary")
      .children(t.t("Sessions to assign")),
    h.input
      .attrs({
        "aria-label": t.t("Search sessions"),
        placeholder: t.t("Search…"),
        type: "text",
      })
      .value(options.search)
      .class(
        "w-full text-sm border border-border rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-primary"
      )
      .on("input", ({ value }) => options.onSearch(value)),
    h.div
      .attrs({ "aria-label": t.t("Sessions to assign"), role: "region" })
      .attr("aria-live", "polite")
      .children(
        h.div.class("text-xs text-foreground-muted mb-2").children(
          options.hasMore && needle === ""
            ? t.t("Showing first %(limit)s — narrow with search or filters", {
                limit: options.sessions.length,
              })
            : t.n("%(count)s session", "%(count)s sessions", shown.length, {
                count: shown.length,
              })
        ),
        shown.length === 0
          ? h.div
              .class("text-center py-8 text-neutral-400")
              .children(
                h.p.class("text-sm").children(t.t("No unassigned sessions."))
              )
          : h.ul
              .class("space-y-2")
              .children(shown.map((session) => UnassignedCard(h, session, t)))
      )
  );
};

export const TimetableBoard = Html.component({
  message: TimetableMessage,
  model: Schema.Struct({
    search: Schema.String,
    selected: Schema.NullOr(Schema.Int),
  }),
  name: "TimetableBoard",
  props: TimetableProps,
}).make({
  init: () => ({ search: "", selected: null }),
  update: {
    ChangedSearch: ($, { value }) => $.evolve({ search: value }),
    SelectedSession: ($, { id }) => $.evolve({ selected: id }),
  },
  view: (h, model) => {
    const t = translator(h.props.locale);
    const { days, eventSlug } = h.props;

    const selected = Option.fromNullishOr(
      days
        .flatMap((day) => day.sessions)
        .find((session) => session.id === model.selected)
    );

    return h.div.class("grid gap-6 lg:grid-cols-[20rem_1fr]").children(
      h.div.class("space-y-4").children(
        BrowsePane(h, {
          hasMore: h.props.hasMoreUnassigned,
          onSearch: (value) => TimetableMessage.ChangedSearch({ value }),
          search: model.search,
          sessions: h.props.unassigned,
          t,
        }),
        h.div
          .class("card p-4")
          .children(SessionDetail(h, { eventSlug, session: selected, t }))
      ),
      h.div.class("space-y-6").children(
        days.length === 0
          ? h.p
              .class("text-sm text-foreground-muted")
              .children(t.t("Nothing is scheduled yet."))
          : days.map((day) =>
              h.section.key(day.label).children(
                h.h3
                  .class(
                    "text-sm font-semibold text-foreground-muted uppercase tracking-wider mb-2"
                  )
                  .children(day.label),
                h.ul.class("grid gap-2 sm:grid-cols-2 xl:grid-cols-3").children(
                  day.sessions.map((session) =>
                    h.li.key(String(session.id)).children(
                      h.button
                        .attrs({
                          "data-session-pk": String(session.id),
                          title: session.title,
                          type: "button",
                        })
                        .class(
                          "timetable-session block w-full text-left rounded-md border border-border bg-bg-secondary px-3 py-2 text-xs hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        )
                        .on(
                          "click",
                          TimetableMessage.SelectedSession({
                            id: session.id,
                          })
                        )
                        .children(
                          h.div
                            .class("font-medium text-foreground wrap-anywhere")
                            .children(session.title),
                          h.div
                            .class("text-foreground-muted")
                            .children(`${session.timeLabel} · ${session.room}`)
                        )
                    )
                  )
                )
              )
            )
      )
    );
  },
});
