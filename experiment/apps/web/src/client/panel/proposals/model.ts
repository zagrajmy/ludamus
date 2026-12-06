import { FormError } from "@zagrajmy/core/contracts";
import { Option, Schema } from "effect";

import {
  ProposalDetailFlags,
  ProposalFormFlags,
  ProposalsFlags,
} from "./flags.js";
import { ChosenFile } from "./message.js";

export const ProposalDetailModel = Schema.Struct({
  ...ProposalDetailFlags.fields,
  isMenuOpen: Schema.Boolean,
});

export type ProposalDetailModel = typeof ProposalDetailModel.Type;

export const ProposalsModel = Schema.Struct({
  ...ProposalsFlags.fields,
  isSaving: Schema.Boolean,
  selected: Schema.Array(Schema.Int),
});

export type ProposalListState = typeof ProposalsModel.Type;

export const ProposalFormModel = Schema.Struct({
  ...ProposalFormFlags.fields,
  cover: Schema.Option(ChosenFile),
  coverCleared: Schema.Boolean,
  errors: Schema.Array(FormError),
  facilitatorSearch: Schema.String,
  isSaving: Schema.Boolean,
  sessionFieldsVersion: Schema.Int,
});

export type ProposalFormModel = typeof ProposalFormModel.Type;

export const initProposalForm = (
  flags: ProposalFormFlags
): ProposalFormModel => ({
  ...flags,
  cover: Option.none(),
  coverCleared: false,
  errors: [],
  facilitatorSearch: "",
  isSaving: false,
  sessionFieldsVersion: 0,
});

export { proposalsQuery, trackFormQuery } from "./query.js";
