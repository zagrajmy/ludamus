import { updateEventSettings } from "./event-settings.js";
import {
  createFacilitator,
  deleteFacilitator,
  restoreFacilitator,
  updateFacilitator,
} from "./facilitators.js";
import {
  acceptProposal,
  bulkChangeProposalStatus,
  changeProposalStatus,
  deleteProposal,
  restoreProposal,
  saveProposal,
} from "./proposals.js";
import { createTrack, deleteTrack, updateTrack } from "./tracks.js";

export const panelCapabilities = [
  updateEventSettings,
  createTrack,
  updateTrack,
  deleteTrack,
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
