import type { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import type { IconData } from "../../../ui/icon.js";
import {
  buildingOfficeOutline,
  calendarOutline,
  documentTextOutline,
  usersOutline,
} from "../../../ui/icons.js";
import type { PanelCurrentEvent } from "../../panel/chrome.js";
import { eventPath } from "../../panel/chrome.js";
import type { DashboardFlags } from "../../panel/dashboard/flags.js";
import { Icon } from "../kit/icon.js";
import type { PanelPageView } from "./panel-view.js";

type Tone = "blue" | "green" | "purple" | "yellow";

const tones: Readonly<
  Record<Tone, Readonly<{ frame: string; glyph: string }>>
> = {
  blue: {
    frame: "bg-blue-100 dark:bg-blue-100/20",
    glyph: "text-blue-600 dark:text-blue-400",
  },
  green: {
    frame: "bg-green-100 dark:bg-green-100/20",
    glyph: "text-green-600 dark:text-green-400",
  },
  purple: {
    frame: "bg-purple-100 dark:bg-purple-100/20",
    glyph: "text-purple-600 dark:text-purple-400",
  },
  yellow: {
    frame: "bg-yellow-100 dark:bg-yellow-100/20",
    glyph: "text-yellow-600 dark:text-yellow-400",
  },
};

const Card = <M>(
  h: Html.H<M>,
  options: Readonly<{
    count: number;
    href: string;
    iconData: IconData;
    label: string;
    note?: string;
    tone: Tone;
  }>
) =>
  h.a
    .attr("href", options.href)
    .class(
      "card p-4 lg:p-6 block ring-offset-[.5px] ring-offset-background hover:ring-1 hover:ring-neutral-200 dark:hover:ring-neutral-600 duration-100"
    )
    .children(
      h.div
        .class("flex items-center justify-between")
        .children(
          h.div.children(
            h.p
              .class("text-xs lg:text-sm text-foreground-muted")
              .children(options.label),
            h.p
              .class("text-2xl lg:text-3xl font-bold text-foreground")
              .children(String(options.count))
          ),
          h.div
            .class(
              `w-10 h-10 lg:w-12 lg:h-12 ${tones[options.tone].frame} rounded-lg flex items-center justify-center`
            )
            .children(
              Icon(
                h,
                options.iconData,
                `w-5 h-5 lg:w-6 lg:h-6 ${tones[options.tone].glyph}`
              )
            )
        ),
      options.note !== undefined &&
        h.p
          .class("text-xs lg:text-sm text-green-600 mt-2 hidden sm:block")
          .children(options.note)
    );

export const dashboardView = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    stats: DashboardFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, stats, t } = options;

  return {
    content: [
      h.div.class("p-4").children(
        h.div
          .class(
            "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-4"
          )
          .children(
            Card(h, {
              count: stats.totalSessions,
              href: eventPath(event.slug, "timetable/"),
              iconData: calendarOutline,
              label: t.t("All Sessions"),
              note: `${stats.scheduledSessions} ${t.t("scheduled")}, ${stats.pendingProposals} ${t.t("pending")}`,
              tone: "blue",
            }),
            Card(h, {
              count: stats.hostsCount,
              href: eventPath(event.slug, "facilitators/"),
              iconData: usersOutline,
              label: t.t("Facilitators"),
              tone: "purple",
            }),
            Card(h, {
              count: stats.roomsCount,
              href: eventPath(event.slug, "venues/"),
              iconData: buildingOfficeOutline,
              label: t.t("Rooms"),
              tone: "green",
            }),
            Card(h, {
              count: stats.totalProposals,
              href: eventPath(event.slug, "proposals/"),
              iconData: documentTextOutline,
              label: t.t("Proposals"),
              tone: "yellow",
            })
          )
      ),
    ],
    header: {
      subtitle: [`${event.name} - ${t.t("Overview")}`],
      title: t.t("Dashboard"),
    },
  };
};
