import { Schema } from "effect";
import { UiSchema } from "effect/ui";

import { CategoryFormFlags, CfpFlags } from "./cfp/flags.js";
import { PanelChromeFlags } from "./chrome.js";
import { DashboardFlags } from "./dashboard/flags.js";
import { EventCreateFlags } from "./event-create/flags.js";
import {
  FacilitatorBinFlags,
  FacilitatorDetailFlags,
  FacilitatorFormFlags,
  FacilitatorsFlags,
} from "./facilitators/flags.js";
import {
  ProposalDetailFlags,
  ProposalFormFlags,
  ProposalsFlags,
} from "./proposals/flags.js";
import {
  EventSettingsFlags,
  ProposalSettingsFlags,
  SphereSettingsFlags,
} from "./settings/flags.js";
import { TimetableFlags } from "./timetable/flags.js";
import { TrackFormFlags, TracksFlags } from "./tracks/flags.js";
import { SpaceCopyFlags, SpaceFormFlags, VenuesFlags } from "./venues/flags.js";

export const PanelPageFlags = UiSchema.TaggedEnum({
  CategoryForm: { flags: CategoryFormFlags },
  Cfp: { flags: CfpFlags },
  Dashboard: { flags: DashboardFlags },
  EventCreate: { flags: EventCreateFlags },
  EventSettings: { flags: EventSettingsFlags },
  FacilitatorBin: { flags: FacilitatorBinFlags },
  FacilitatorDetail: { flags: FacilitatorDetailFlags },
  FacilitatorForm: { flags: FacilitatorFormFlags },
  Facilitators: { flags: FacilitatorsFlags },
  ProposalDetail: { flags: ProposalDetailFlags },
  ProposalForm: { flags: ProposalFormFlags },
  ProposalSettings: { flags: ProposalSettingsFlags },
  Proposals: { flags: ProposalsFlags },
  SpaceCopy: { flags: SpaceCopyFlags },
  SpaceForm: { flags: SpaceFormFlags },
  SphereSettings: { flags: SphereSettingsFlags },
  Timetable: { flags: TimetableFlags },
  TrackForm: { flags: TrackFormFlags },
  Tracks: { flags: TracksFlags },
  Venues: { flags: VenuesFlags },
});

export type PanelPageFlags = typeof PanelPageFlags.Type;

export const PanelFlags = Schema.Struct({
  chrome: PanelChromeFlags,
  page: PanelPageFlags,
});

export type PanelFlags = typeof PanelFlags.Type;
