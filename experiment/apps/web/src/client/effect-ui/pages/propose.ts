import { Option } from "effect";
import { Html } from "effect/ui/html";

import type { Translator } from "../../../ui/i18n.js";
import { translator } from "../../../ui/i18n.js";
import { ProposeFlags } from "../../propose/flags.js";
import { stepsOf } from "../../propose/model.js";
import {
  DETAILS_FORM_ID,
  LoadHref,
  LoadWithFlash,
  PostStep,
  ReadFormSnapshot,
  SubmitProposal,
} from "../propose/commands.js";
import { DetailsStep } from "../propose/details.js";
import type { H } from "../propose/fields.js";
import {
  CopyIntent,
  ProposeMessage,
  UndoIntent,
  WizardModel,
} from "../propose/message.js";
import { ReviewStep } from "../propose/review.js";
import { CategoryStep, DaysStep, PersonalStep } from "../propose/steps.js";
import type { Ctx } from "../propose/steps.js";
import {
  accept,
  currentCategory,
  NavigateTo,
  initialWizard,
  postedFrom,
  previousStep,
  refusal,
  snapshot,
} from "../propose/update.js";
import { IslandSlot } from "../shell/islands.js";

export const ProposeContent = <M>(
  h: Html.H<M>,
  options: Readonly<{ eventName: string; t: Translator }>
) =>
  h.div.children(
    h.div
      .class("mb-6 text-center")
      .children(
        h.h1
          .class("text-2xl sm:text-3xl font-bold text-foreground mb-2")
          .children(options.t.t("Propose Session")),
        `${options.t.t("Submit a session proposal for")} ${options.eventName}`
      ),
    IslandSlot(h, "wizard"),
    h.p
      .class("max-w-2xl mx-auto mt-6 text-sm text-center text-foreground-muted")
      .children(
        options.t.t(
          "Proposals are reviewed by organizers. You'll be notified when yours is accepted and added to the agenda."
        )
      )
  );

const StepView = (h: H, ctx: Ctx) => {
  if (ctx.model.step === "category") {
    return CategoryStep(h, ctx);
  }

  if (ctx.model.step === "days") {
    return DaysStep(h, ctx);
  }

  if (ctx.model.step === "details") {
    return DetailsStep(h, ctx);
  }

  return ctx.model.step === "personal"
    ? PersonalStep(h, ctx)
    : ReviewStep(h, ctx);
};

export const ProposeWizard = Html.component({
  message: ProposeMessage,
  model: WizardModel,
  name: "ProposeWizard",
  props: ProposeFlags,
}).make({
  init: ($) => $.set(initialWizard($.props)),
  update: {
    AcceptedStep: ($, { accepted, data, descriptionHtml }) =>
      accept({
        accepted,
        data,
        descriptionHtml,
        flags: $.props,
        model: $.model,
      }),
    BrokeAvatar: ($) => $.evolve({ isAvatarBroken: true }),
    ChangedDescription: ($, { value }) =>
      $.evolve({
        detailsDraft: (draft) => ({ ...draft, description: [value] }),
      }),
    ClickedBack: ($, { from }) =>
      $.evolve({
        copiedSnapshot: null,
        errors: {},
        formRevision: (revision) => revision + 1,
        isCopyMenuOpen: false,
        requestFailed: false,
        step: previousStep({ flags: $.props, from, model: $.model }),
      }),
    ClickedCopyFrom: ($, { sessionId }) =>
      $.run(
        ReadFormSnapshot.make({
          formId: DETAILS_FORM_ID,
          intent: CopyIntent.make({ sessionId }),
        })
      ),
    ClickedSubmitProposal: ($) =>
      $.evolve({ isBusy: true, requestFailed: false }).run(
        SubmitProposal.make({
          availability: $.model.availability,
          categoryId:
            currentCategory({ flags: $.props, model: $.model })?.id ?? null,
          details: $.model.details ?? {},
          eventSlug: $.props.eventSlug,
          personal: $.model.personal,
          successText: translator($.props.locale).t(
            "Session proposal '{}' submitted successfully!"
          ),
        })
      ),
    ClickedUndoCopy: ($) =>
      $.run(
        ReadFormSnapshot.make({
          formId: DETAILS_FORM_ID,
          intent: UndoIntent.make({}),
        })
      ),
    CompletedNavigation: ($) => $.model,
    EnhancedWriteIn: ($, { name }) =>
      $.model.enhancedWriteIns.includes(name)
        ? $.model
        : $.evolve({
            enhancedWriteIns: (names) => [...names, name],
          }),
    FailedEnhanceWriteIn: ($) => $.model,
    FailedRequest: ($) => $.evolve({ isBusy: false, requestFailed: true }),
    FailedSubmitProposal: ($, { errors, reason, step }) => {
      if (reason === "Invalid" && step !== null) {
        const steps = stepsOf({
          categoryId: $.model.categoryId,
          flags: $.props,
        });

        return $.evolve({
          errors,
          isBusy: false,
          step: steps.includes(step) ? step : $.model.step,
        });
      }

      const outcome = refusal({ flags: $.props, model: $.model, reason });

      return Option.match(outcome.navigation, {
        onNone: () => outcome.model,
        onSome: NavigateTo.$match({
          Flash: ({ href, text }) =>
            $.set(outcome.model).run(
              LoadWithFlash.make({ href, level: "error", text })
            ),
          Href: ({ href }) => $.set(outcome.model).run(LoadHref.make({ href })),
        }),
      });
    },
    ReadForm: ($, { data, intent }) =>
      snapshot({ data, flags: $.props, intent, model: $.model }),
    RejectedStep: ($, { errors }) => $.evolve({ errors, isBusy: false }),
    SubmittedStep: ($, { entries, step }) =>
      $.evolve({ isBusy: true, requestFailed: false }).run(
        PostStep.make({
          categoryId: $.model.categoryId,
          data: postedFrom(entries),
          eventSlug: $.props.eventSlug,
          step,
        })
      ),
    ToggledCopyMenu: ($, { isOpen }) => $.evolve({ isCopyMenuOpen: isOpen }),
  },
  view: (h, model) =>
    StepView(h, {
      category: currentCategory({ flags: h.props, model }),
      flags: h.props,
      model,
      steps: stepsOf({ categoryId: model.categoryId, flags: h.props }),
      t: translator(h.props.locale),
    }),
});
