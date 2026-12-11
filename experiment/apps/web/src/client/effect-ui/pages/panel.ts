import { Option, Predicate } from "effect";
import type { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import type {
  PanelChromeFlags,
  PanelCurrentEvent,
} from "../../panel/chrome.js";
import { PanelPageFlags } from "../../panel/flags.js";
import type { ShellFlags } from "../../shell/flags.js";
import { bullet } from "../../shell/title.js";
import type { PageTitle } from "../../shell/title.js";
import { PanelFrame } from "../shell/panel-frame.js";
import { categoryFormView } from "./panel-category-form.js";
import { cfpView } from "./panel-cfp.js";
import { dashboardView } from "./panel-dashboard.js";
import { eventCreateView } from "./panel-event-create.js";
import { eventSettingsView } from "./panel-event-settings.js";
import {
  facilitatorBinView,
  facilitatorDetailView,
  facilitatorFormView,
} from "./panel-facilitator-pages.js";
import {
  FacilitatorsContent,
  facilitatorsHeader,
} from "./panel-facilitators.js";
import { proposalDetailView } from "./panel-proposal-detail.js";
import { proposalFormView } from "./panel-proposal-form.js";
import { proposalSettingsView } from "./panel-proposal-settings.js";
import { proposalsView } from "./panel-proposals.js";
import { sphereSettingsView } from "./panel-sphere-settings.js";
import { timetableView } from "./panel-timetable.js";
import { trackFormView, tracksView } from "./panel-tracks.js";
import { spaceCopyView, spaceFormView, venuesView } from "./panel-venues.js";
import type { PanelPageView } from "./panel-view.js";

const portedTags = new Set<PanelPageFlags["_tag"]>([
  "CategoryForm",
  "Cfp",
  "Dashboard",
  "EventCreate",
  "EventSettings",
  "FacilitatorBin",
  "FacilitatorDetail",
  "FacilitatorForm",
  "Facilitators",
  "ProposalDetail",
  "ProposalForm",
  "ProposalSettings",
  "Proposals",
  "SpaceCopy",
  "SpaceForm",
  "SphereSettings",
  "Timetable",
  "TrackForm",
  "Tracks",
  "Venues",
]);

export const isPortedPanelPage = (page: PanelPageFlags) =>
  portedTags.has(page._tag);

const emptyView = <M>(h: Html.H<M>, t: Translator): PanelPageView<M> => ({
  content: [h.text("")],
  header: { subtitle: [], title: t.t("Dashboard") },
});

const sphereLevelView = <M>(
  h: Html.H<M>,
  options: Readonly<{ page: PanelPageFlags; t: Translator }>
): PanelPageView<M> => {
  const { page, t } = options;

  if (Predicate.isTagged(page, "EventCreate")) {
    return eventCreateView(h, { flags: page.flags, t });
  }

  return Predicate.isTagged(page, "SphereSettings")
    ? sphereSettingsView(h, { flags: page.flags, t })
    : emptyView(h, t);
};

const viewOf = <M>(
  h: Html.H<M>,
  options: Readonly<{
    event: PanelCurrentEvent;
    page: PanelPageFlags;
    t: Translator;
  }>
): PanelPageView<M> => {
  const { event, t } = options;

  return PanelPageFlags.match(options.page, {
    CategoryForm: ({ flags }) => categoryFormView(h, { event, flags, t }),
    Cfp: ({ flags }) => cfpView(h, { event, flags, t }),
    Dashboard: ({ flags }) => dashboardView(h, { event, stats: flags, t }),
    EventCreate: ({ flags }) => eventCreateView(h, { flags, t }),
    EventSettings: () => eventSettingsView(h, { event, t }),
    FacilitatorBin: ({ flags }) => facilitatorBinView(h, { event, flags, t }),
    FacilitatorDetail: ({ flags }) =>
      facilitatorDetailView(h, { event, flags, t }),
    FacilitatorForm: ({ flags }) => facilitatorFormView(h, { event, flags, t }),
    Facilitators: ({ flags }) => ({
      content: [FacilitatorsContent(h, { event, flags, t })],
      header: facilitatorsHeader(h, { event, t }),
    }),
    ProposalDetail: ({ flags }) => proposalDetailView(h, { event, flags, t }),
    ProposalForm: ({ flags }) => proposalFormView(h, { event, flags, t }),
    ProposalSettings: () => proposalSettingsView(h, { event, t }),
    Proposals: ({ flags }) => proposalsView(h, { event, flags, t }),
    SpaceCopy: ({ flags }) => spaceCopyView(h, { event, flags, t }),
    SpaceForm: ({ flags }) => spaceFormView(h, { event, flags, t }),
    SphereSettings: ({ flags }) => sphereSettingsView(h, { flags, t }),
    Timetable: () => timetableView(h, { event, t }),
    TrackForm: ({ flags }) => trackFormView(h, { event, flags, t }),
    Tracks: ({ flags }) => tracksView(h, { event, flags, t }),
    Venues: ({ flags }) => venuesView(h, { event, flags, t }),
  });
};

export const PanelPage = <M>(
  h: Html.H<M>,
  options: Readonly<{
    chrome: PanelChromeFlags;
    page: PanelPageFlags;
    shell: ShellFlags;
    t: Translator;
  }>
) => {
  const { chrome, page, shell, t } = options;

  const view = Option.match(chrome.currentEvent, {
    onNone: () => sphereLevelView(h, { page, t }),
    onSome: (event) => viewOf(h, { event, page, t }),
  });

  return PanelFrame(h, {
    chrome,
    content: view.content,
    header: view.header,
    shell,
    t,
  });
};

const pageTitleOf = (page: PanelPageFlags, t: Translator) =>
  PanelPageFlags.match(page, {
    CategoryForm: ({ flags }) =>
      flags.editing ? t.t("Configure Category") : t.t("New Category"),
    Cfp: () => t.t("Session configuration"),
    Dashboard: () => t.t("Dashboard"),
    EventCreate: () => t.t("New event"),
    EventSettings: () => t.t("Event Settings"),
    FacilitatorBin: () => `${t.t("Bin")}${bullet}${t.t("Facilitators")}`,
    FacilitatorDetail: ({ flags }) =>
      `${flags.displayName}${bullet}${t.t("Facilitators")}`,
    FacilitatorForm: ({ flags }) =>
      Option.isSome(flags.facilitatorSlug)
        ? t.t("Edit Facilitator")
        : t.t("New Facilitator"),
    Facilitators: () => t.t("Facilitators"),
    ProposalDetail: ({ flags }) => `${flags.title}${bullet}${t.t("Proposals")}`,
    ProposalForm: ({ flags }) =>
      Option.isSome(flags.proposalId)
        ? t.t("Edit Proposal")
        : t.t("New Proposal"),
    ProposalSettings: () => t.t("Call for proposals"),
    Proposals: () => t.t("Proposals"),
    SpaceCopy: () => t.t("Copy space"),
    SpaceForm: ({ flags }) =>
      flags.editing ? t.t("Edit space") : t.t("New space"),
    SphereSettings: () => t.t("Sphere settings"),
    Timetable: () => t.t("Schedule"),
    TrackForm: ({ flags }) =>
      Option.isSome(flags.trackSlug) ? t.t("Edit Track") : t.t("New Track"),
    Tracks: () => t.t("Tracks"),
    Venues: () => t.t("Venues"),
  });

export const panelTitle = (
  options: Readonly<{
    chrome: PanelChromeFlags;
    page: PanelPageFlags;
    sphereName: string;
    t: Translator;
  }>
): PageTitle => {
  const pageTitle = pageTitleOf(options.page, options.t);

  return {
    name: Option.match(options.chrome.currentEvent, {
      onNone: () => `${pageTitle}${bullet}${options.sphereName}`,
      onSome: (event) => `${pageTitle}${bullet}${event.name}`,
    }),
    sphereSuffix: false,
  };
};
