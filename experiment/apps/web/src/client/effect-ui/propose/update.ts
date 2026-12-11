import { AcceptedStep } from "@zagrajmy/core/contracts";
import { Data, Option } from "effect";

import { translator } from "../../../ui/i18n.js";
import { answersToPosted } from "../../propose/answers.js";
import { proposePath } from "../../propose/flags.js";
import type { ProposeFlags } from "../../propose/flags.js";
import {
  categoryOf,
  initialDetailsDraft,
  stepsOf,
} from "../../propose/model.js";
import type { PostedForm } from "../../propose/model.js";
import { SnapshotIntent } from "./message.js";
import type { SubmitRefusal, WizardModel } from "./message.js";

const LOGIN_URL = "/crowd/login-required/";

export const initialWizard = (flags: ProposeFlags): WizardModel => {
  const categoryId =
    flags.categories.length === 1 ? (flags.categories[0]?.id ?? null) : null;

  const steps = stepsOf({ categoryId, flags });

  return {
    acceptedDetails: null,
    acceptedPersonal: steps.includes("personal")
      ? null
      : { answers: flags.account.answers, contactEmail: flags.account.email },
    availability: [],
    categoryId,
    copiedSnapshot: null,
    descriptionHtml: "",
    details: null,
    detailsDraft: initialDetailsDraft(flags),
    enhancedWriteIns: [],
    errors: {},
    formRevision: 0,
    isAvatarBroken: false,
    isBusy: false,
    isCopyMenuOpen: false,
    personal: null,
    personalDraft: {
      ...flags.personalFormValues,
      contact_email: [flags.account.email],
    },
    requestFailed: false,
    step: steps[0] ?? "review",
  };
};

export const postedFrom = (
  entries: readonly (readonly [string, string])[]
): PostedForm => {
  const posted: Record<string, string[]> = {};

  for (const [name, value] of entries) {
    posted[name] = [...(posted[name] ?? []), value];
  }

  return posted;
};

const nextStep = (
  options: Readonly<{
    flags: ProposeFlags;
    from: WizardModel["step"];
    model: WizardModel;
  }>
) => {
  const steps = stepsOf({
    categoryId: options.model.categoryId,
    flags: options.flags,
  });

  return steps[steps.indexOf(options.from) + 1] ?? "review";
};

export const previousStep = (
  options: Readonly<{
    flags: ProposeFlags;
    from: WizardModel["step"];
    model: WizardModel;
  }>
) => {
  const steps = stepsOf({
    categoryId: options.model.categoryId,
    flags: options.flags,
  });

  const index = steps.indexOf(options.from);

  return index <= 0 ? options.from : (steps[index - 1] ?? options.from);
};

const withCategory = (
  options: Readonly<{
    categoryId: number;
    flags: ProposeFlags;
    model: WizardModel;
  }>
): WizardModel =>
  options.model.categoryId === options.categoryId
    ? options.model
    : {
        ...options.model,
        acceptedDetails: null,
        availability: [],
        categoryId: options.categoryId,
        copiedSnapshot: null,
        descriptionHtml: "",
        details: null,
        detailsDraft: initialDetailsDraft(options.flags),
        formRevision: options.model.formRevision + 1,
      };

export const accept = (
  options: Readonly<{
    accepted: AcceptedStep;
    data: PostedForm;
    descriptionHtml: string;
    flags: ProposeFlags;
    model: WizardModel;
  }>
): WizardModel => {
  const { accepted, data, flags, model } = options;
  const settled = { ...model, errors: {}, isBusy: false, requestFailed: false };

  return AcceptedStep.match(accepted, {
    CategoryAccepted: (chosen) => {
      const picked = withCategory({
        categoryId: chosen.categoryId,
        flags,
        model: settled,
      });

      return {
        ...picked,
        step: nextStep({ flags, from: "category", model: picked }),
      };
    },
    DaysAccepted: (days) => ({
      ...settled,
      availability: days.availability,
      step: nextStep({ flags, from: "days", model: settled }),
    }),
    DetailsAccepted: (shown) => {
      const { details } = shown;

      return {
        ...settled,
        acceptedDetails: { details, trackIds: shown.trackIds },
        descriptionHtml: options.descriptionHtml,
        details: data,
        detailsDraft: {
          ...answersToPosted(shown.formValues),
          description: [details.description],
          duration: details.duration === "" ? [] : [details.duration],
          facilitator_name: [details.facilitatorName],
          min_age: [String(details.minAge)],
          participants_limit:
            details.participantsLimit === 0
              ? []
              : [String(details.participantsLimit)],
          title: [details.title],
          track_pks: shown.trackIds.map(String),
        },
        formRevision: model.formRevision + 1,
        step: nextStep({ flags, from: "details", model: settled }),
      };
    },
    PersonalAccepted: (personal) => ({
      ...settled,
      acceptedPersonal: personal.personal,
      personal: data,
      personalDraft: answersToPosted(personal.formValues),
      step: nextStep({ flags, from: "personal", model: settled }),
    }),
  });
};

export const snapshot = (
  options: Readonly<{
    data: PostedForm;
    flags: ProposeFlags;
    intent: SnapshotIntent;
    model: WizardModel;
  }>
): WizardModel => {
  const { data, flags, intent, model } = options;

  const undo = (): WizardModel => ({
    ...model,
    copiedSnapshot: null,
    detailsDraft: { ...data, ...model.copiedSnapshot },
    formRevision: model.formRevision + 1,
  });

  const copy = (sessionId: number): WizardModel => {
    const values = flags.reusableSessions
      .find((session) => session.sessionId === sessionId)
      ?.formValues.find(
        (entry) => entry.categoryId === model.categoryId
      )?.values;

    if (values === undefined) {
      return { ...model, isCopyMenuOpen: false };
    }

    const copied = answersToPosted(values);

    const before: PostedForm = Object.fromEntries(
      Object.keys(copied).map((name) => [name, data[name] ?? []])
    );

    return {
      ...model,
      copiedSnapshot: model.copiedSnapshot ?? before,
      detailsDraft: { ...data, ...copied },
      formRevision: model.formRevision + 1,
      isCopyMenuOpen: false,
    };
  };

  return SnapshotIntent.match(intent, {
    Copy: (wanted) => copy(wanted.sessionId),
    Undo: undo,
  });
};

export type Navigation = Data.TaggedEnum<{
  Flash: { readonly href: string; readonly text: string };
  Href: { readonly href: string };
}>;

export const NavigateTo = Data.taggedEnum<Navigation>();

export const refusal = (
  options: Readonly<{
    flags: ProposeFlags;
    model: WizardModel;
    reason: SubmitRefusal;
  }>
): Readonly<{ model: WizardModel; navigation: Option.Option<Navigation> }> => {
  const { flags, model, reason } = options;
  const { t } = translator(flags.locale);
  const propose = proposePath(flags.eventSlug);
  const idle = { ...model, isBusy: false };

  const flash = (href: string, text: string) => ({
    model: idle,
    navigation: Option.some(NavigateTo.Flash({ href, text })),
  });

  const failed = {
    model: { ...idle, requestFailed: true },
    navigation: Option.none<Navigation>(),
  };

  const closed = t(
    "Proposal submission is not currently active for this event."
  );

  const outcomes: Readonly<
    Record<
      SubmitRefusal,
      () => Readonly<{
        model: WizardModel;
        navigation: Option.Option<Navigation>;
      }>
    >
  > = {
    CategoryRequired: () =>
      flash(propose, t("Please select a category first.")),
    ClosedHiddenEvent: () => flash("/", closed),
    ClosedOpenEvent: () =>
      flash(`/event/${encodeURIComponent(flags.eventSlug)}/`, closed),
    Invalid: () => failed,
    NotFound: () => flash(propose, t("Invalid category.")),
    SignIn: () => ({
      model: idle,
      navigation: Option.some(
        NavigateTo.Href({ href: `${LOGIN_URL}?next=${propose}` })
      ),
    }),
    Throttled: () =>
      flash(propose, t("Please wait before submitting another proposal.")),
    Unknown: () => failed,
  };

  return outcomes[reason]();
};

export const currentCategory = (
  options: Readonly<{ flags: ProposeFlags; model: WizardModel }>
) =>
  categoryOf({
    categoryId: options.model.categoryId,
    flags: options.flags,
  });
