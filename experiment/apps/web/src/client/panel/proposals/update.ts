import { Option } from "effect";
import type { Update } from "foldkit";
import { modifyFields } from "foldkit/struct";

import type { Translator } from "../../../ui/i18n.js";
import { BROKEN_SAVE, PanelFailure, refusalText } from "../failure.js";
import type { FlashNote } from "../failure.js";
import { PanelOut } from "../out.js";
import {
  BulkChangeStatus,
  FocusFirstMenuItem,
  FocusMenuButton,
  ReadCover,
  SaveProposal,
} from "./command.js";
import type { BulkOutcome } from "./message.js";
import {
  ProposalDetailMessage,
  ProposalFormMessage,
  ProposalListMessage,
} from "./message.js";
import type {
  ProposalDetailModel,
  ProposalFormModel,
  ProposalListState,
} from "./model.js";
import { proposalsQuery, trackFormQuery } from "./model.js";

type ListReturn = Update.ReturnWithOutMessage<
  ProposalListState,
  ProposalListMessage,
  PanelOut
>;

const fieldPrefix = "field_";

const navigate = (model: ProposalListState, query: string): ListReturn => ({
  model,
  outMessage: PanelOut.RequestedNavigation({
    href: `${model.listPath}?${query}`,
    notes: [],
  }),
});

const bulkNotes = (options: {
  readonly outcome: typeof BulkOutcome.Type;
  readonly translator: Translator;
}): readonly FlashNote[] => {
  const { outcome, translator } = options;

  return [
    ...(outcome.applied > 0
      ? [
          {
            level: "success" as const,
            text: translator.n(
              "%(count)d proposal updated.",
              "%(count)d proposals updated.",
              outcome.applied,
              { count: outcome.applied }
            ),
          },
        ]
      : []),
    ...(outcome.scheduled > 0
      ? [
          {
            level: "warning" as const,
            text: translator.n(
              "%(count)d scheduled proposal was skipped; remove it from the timetable to change its status.",
              "%(count)d scheduled proposals were skipped; remove them from the timetable to change their status.",
              outcome.scheduled,
              { count: outcome.scheduled }
            ),
          },
        ]
      : []),
    ...(outcome.missing > 0
      ? [
          {
            level: "error" as const,
            text: translator.n(
              "%(count)d proposal could not be found.",
              "%(count)d proposals could not be found.",
              outcome.missing,
              { count: outcome.missing }
            ),
          },
        ]
      : []),
  ];
};

export const updateProposalList = (
  model: ProposalListState,
  message: ProposalListMessage,
  translator: Translator
): ListReturn => {
  const reload = (notes: readonly FlashNote[]): ListReturn => ({
    model: modifyFields(model, { isSaving: () => false }),
    outMessage: PanelOut.RequestedNavigation({
      href: model.fullPath,
      notes,
    }),
  });

  return ProposalListMessage.match<ListReturn>(message, {
    ChangedFilter: ({ name, value }) => {
      if (name.startsWith(fieldPrefix)) {
        const id = Number(name.slice(fieldPrefix.length));

        const fields = model.fields.map((field) =>
          field.id === id ? { ...field, value } : field
        );

        return navigate(
          { ...model, fields },
          proposalsQuery(model.filters, fields)
        );
      }

      const filters = { ...model.filters, [name]: value };
      const next = { ...model, filters };

      return name === "search"
        ? { model: next }
        : navigate(next, proposalsQuery(filters, model.fields));
    },
    ChangedTrack: ({ value }) =>
      navigate(
        model,
        trackFormQuery({
          fields: model.fields,
          filters: model.filters,
          statusValue: model.filters.status,
          track: value,
        })
      ),
    FailedBulk: ({ failure }) =>
      PanelFailure.match<ListReturn>(failure, {
        Broken: () =>
          reload([{ level: "error", text: translator.t(BROKEN_SAVE) }]),
        Conflict: () => reload([]),
        Invalid: () => reload([]),
        Missing: () =>
          reload([
            { level: "error", text: translator.t("Proposal not found.") },
          ]),
        Refused: ({ reason }) =>
          reload([{ level: "error", text: refusalText(reason, translator) }]),
        Scheduled: () => reload([]),
      }),
    SubmittedBulk: ({ status }) =>
      model.isSaving || model.selected.length === 0
        ? { model }
        : {
            commands: [
              BulkChangeStatus({
                eventSlug: model.eventSlug,
                proposalIds: model.selected,
                status,
              }),
            ],
            model: modifyFields(model, { isSaving: () => true }),
          },
    SubmittedFilters: () =>
      navigate(model, proposalsQuery(model.filters, model.fields)),
    SucceededBulk: ({ outcome }) => reload(bulkNotes({ outcome, translator })),
    ToggledAll: ({ checked }) => ({
      model: {
        ...model,
        selected: checked ? model.rows.map((row) => row.id) : [],
      },
    }),
    ToggledRow: ({ checked, id }) => ({
      model: {
        ...model,
        selected: checked
          ? [...model.selected.filter((known) => known !== id), id]
          : model.selected.filter((known) => known !== id),
      },
    }),
  });
};

type DetailReturn = Update.ReturnWithOutMessage<
  ProposalDetailModel,
  ProposalDetailMessage,
  PanelOut
>;

export const updateProposalDetail = (
  model: ProposalDetailModel,
  message: ProposalDetailMessage
): DetailReturn =>
  ProposalDetailMessage.match<DetailReturn>(message, {
    ClosedMenu: ({ refocus }) => ({
      commands: refocus ? [FocusMenuButton()] : [],
      model: modifyFields(model, { isMenuOpen: () => false }),
    }),
    CompletedFocus: () => ({ model }),
    OpenedMenu: ({ focusFirst }) => ({
      commands: focusFirst ? [FocusFirstMenuItem()] : [],
      model: modifyFields(model, { isMenuOpen: () => true }),
    }),
  });

type FormReturn = Update.ReturnWithOutMessage<
  ProposalFormModel,
  ProposalFormMessage,
  PanelOut
>;

const toggled = (ids: readonly number[], id: number, checked: boolean) =>
  checked
    ? [...ids.filter((known) => known !== id), id]
    : ids.filter((known) => known !== id);

const detailHref = (model: ProposalFormModel, id: number) => {
  const base = `/panel/event/${model.eventSlug}/proposals/${id}/`;

  return model.next === ""
    ? base
    : `${base}?${new URLSearchParams({ next: model.next }).toString()}`;
};

export const updateProposalForm = (
  model: ProposalFormModel,
  message: ProposalFormMessage,
  translator: Translator
): FormReturn =>
  ProposalFormMessage.match<FormReturn>(message, {
    ChangedCategory: ({ value }) => ({
      model: modifyFields(model, {
        sessionFieldsVersion: (version) => version + 1,
        values: (values) => modifyFields(values, { categoryId: () => value }),
      }),
    }),
    ChangedFacilitatorSearch: ({ value }) => ({
      model: modifyFields(model, { facilitatorSearch: () => value }),
    }),
    ChangedText: ({ name, value }) => ({
      model: { ...model, values: { ...model.values, [name]: value } },
    }),
    ChosenCover: ({ cover }) => ({
      model: modifyFields(model, {
        cover: () => Option.some(cover),
        coverCleared: () => false,
      }),
    }),
    ClearedCover: () => ({
      model: modifyFields(model, {
        cover: () => Option.none(),
        coverCleared: () => true,
      }),
    }),
    FailedReadCover: () => ({ model }),
    FailedSaveProposal: ({ failure }) => {
      const settled = modifyFields(model, { isSaving: () => false });

      const leave = (text: string): FormReturn => ({
        model: settled,
        outMessage: PanelOut.RequestedNavigation({
          href: `/panel/event/${model.eventSlug}/proposals/`,
          notes: [{ level: "error", text }],
        }),
      });

      return PanelFailure.match<FormReturn>(failure, {
        Broken: () => ({
          model: modifyFields(settled, {
            errors: () => [{ field: "", msgid: BROKEN_SAVE, vars: {} }],
          }),
        }),
        Conflict: () => ({ model: settled }),
        Invalid: ({ errors }) => ({
          model: modifyFields(settled, { errors: () => errors }),
        }),
        Missing: () => leave(translator.t("Proposal not found.")),
        Refused: ({ reason }) => leave(refusalText(reason, translator)),
        Scheduled: () => ({ model: settled }),
      });
    },
    PickedCover: ({ files }) => {
      const [file] = files;

      return file === undefined
        ? { model }
        : { commands: [ReadCover({ file })], model };
    },
    SubmittedProposalForm: () =>
      model.isSaving
        ? { model }
        : {
            commands: [
              SaveProposal({
                ...model.values,
                coverImage: Option.match(model.cover, {
                  onNone: () => null,
                  onSome: (cover) => ({
                    dataUrl: cover.dataUrl,
                    name: cover.name,
                  }),
                }),
                coverImageClear: model.coverCleared,
                eventSlug: model.eventSlug,
                proposalId: Option.getOrNull(model.proposalId),
              }),
            ],
            model: modifyFields(model, { isSaving: () => true }),
          },
    SucceededSaveProposal: ({ id }) => ({
      model,
      outMessage: PanelOut.RequestedNavigation({
        href: Option.isSome(model.proposalId)
          ? detailHref(model, id)
          : `/panel/event/${model.eventSlug}/proposals/${id}/`,
        notes: [
          {
            level: "success",
            text: Option.isSome(model.proposalId)
              ? translator.t("Proposal updated successfully.")
              : translator.t("Proposal created successfully."),
          },
        ],
      }),
    }),
    ToggledFacilitator: ({ checked, id }) => ({
      model: {
        ...model,
        values: {
          ...model.values,
          facilitatorIds: toggled(model.values.facilitatorIds, id, checked),
        },
      },
    }),
    ToggledTrack: ({ checked, id }) => ({
      model: {
        ...model,
        values: {
          ...model.values,
          trackIds: toggled(model.values.trackIds, id, checked),
        },
      },
    }),
  });
