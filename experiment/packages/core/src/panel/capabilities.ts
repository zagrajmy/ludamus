import {
  createCategory,
  deleteCategory,
  updateCategory,
} from "./categories.js";
import { updateEventSettings } from "./event-settings.js";
import {
  createFacilitator,
  deleteFacilitator,
  restoreFacilitator,
  updateFacilitator,
} from "./facilitators.js";
import { updateProposalSettings } from "./proposal-settings.js";
import {
  acceptProposal,
  bulkChangeProposalStatus,
  changeProposalStatus,
  deleteProposal,
  restoreProposal,
  saveProposal,
} from "./proposals.js";
import { updateSphereSettings } from "./sphere-settings.js";
import { createTrack, deleteTrack, updateTrack } from "./tracks.js";
import {
  copySpaceToEvent,
  createSpace,
  deleteSpace,
  duplicateSpace,
  reorderSpaces,
  updateSpace,
} from "./venues.js";

export const panelCapabilities = [
  updateEventSettings,
  updateProposalSettings,
  updateSphereSettings,
  createSpace.capability,
  updateSpace.capability,
  deleteSpace.capability,
  duplicateSpace.capability,
  copySpaceToEvent.capability,
  reorderSpaces.capability,
  createTrack.capability,
  updateTrack.capability,
  deleteTrack.capability,
  createCategory,
  updateCategory,
  deleteCategory,
  createFacilitator,
  updateFacilitator,
  deleteFacilitator,
  restoreFacilitator,
  changeProposalStatus,
  bulkChangeProposalStatus,
  deleteProposal,
  restoreProposal,
  saveProposal,
  acceptProposal,
] as const;
