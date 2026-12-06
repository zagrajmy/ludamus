import type { ProposeStep } from "@zagrajmy/core/contracts";
import type { View } from "effect/ui";

import { cx } from "../../../ui/cx.js";
import type { Translator } from "../../../ui/i18n.js";
import type { CategoryView, ProposeFlags } from "../../propose/flags.js";
import { errorsOf, lastValue } from "../../propose/look.js";
import { STEP_FORM_ID } from "./commands.js";
import { DESCRIPTION_KEY, DynamicField, RichBlock, flag } from "./fields.js";
import type { H } from "./fields.js";
import { ProposeMessage } from "./message.js";
import type { WizardModel } from "./message.js";

export type Ctx = Readonly<{
  category: CategoryView | null;
  flags: ProposeFlags;
  model: WizardModel;
  steps: readonly ProposeStep[];
  t: Translator;
}>;

type Children = View.Children<ProposeMessage, never>;

const stepLabel = (t: Translator, step: ProposeStep): string =>
  ({
    category: t.t("Category"),
    days: t.t("When"),
    details: t.tc("wizard step", "Session"),
    personal: t.t("Your info"),
    review: t.t("Review"),
  })[step];

const stepState = (options: Readonly<{ index: number; current: number }>) => ({
  isCurrent: options.index === options.current,
  isDone: options.index < options.current,
});

const StepConnector = (h: H, reached: boolean) =>
  h.span
    .attr("aria-hidden", "true")
    .class(
      cx(
        "absolute top-4 h-0.5 -translate-y-1/2",
        reached ? "bg-primary" : "bg-border"
      )
    )
    .style({ left: "calc(-50% + 1.25rem)", right: "calc(50% + 1.25rem)" });

export const Stepper = (h: H, ctx: Ctx) => {
  const current = ctx.steps.indexOf(ctx.model.step);

  return h.nav
    .attr("aria-label", ctx.t.t("Proposal progress"))
    .class("mb-6")
    .children(
      h.ol
        .class(
          "grid w-fit max-w-full mx-auto grid-flow-col auto-cols-[minmax(0,1fr)]"
        )
        .children(
          ctx.steps.map((step, index) => {
            const { isCurrent, isDone } = stepState({ current, index });

            return h.li
              .key(step)
              .attr("aria-current", isCurrent ? "step" : undefined)
              .class("flex flex-col items-center relative px-2")
              .children(
                index > 0 && StepConnector(h, isDone || isCurrent),
                h.span
                  .class(
                    cx(
                      "relative z-10 flex items-center justify-center w-8 h-8 rounded-full border-2 text-xs font-semibold transition-colors",
                      isDone && "bg-primary border-primary text-white",
                      isCurrent &&
                        "bg-primary border-primary text-white ring-4 ring-primary/20",
                      !isDone &&
                        !isCurrent &&
                        "bg-[--color-bg-secondary] border-border text-foreground-muted"
                    )
                  )
                  .children(isDone ? "✓" : String(index + 1)),
                h.span
                  .class(
                    cx(
                      "mt-2 text-center text-xs sm:text-sm leading-tight",
                      isCurrent && "text-foreground font-medium",
                      isDone && "text-foreground",
                      !isDone && !isCurrent && "text-foreground-muted"
                    )
                  )
                  .children(stepLabel(ctx.t, step))
              );
          })
        )
    );
};

export const ProposalDescription = (h: H, ctx: Ctx) =>
  ctx.flags.descriptionHtml !== "" &&
  RichBlock(h, {
    className: "prose prose-sm dark:prose-invert mb-6",
    html: ctx.flags.descriptionHtml,
    key: DESCRIPTION_KEY,
  });

export const RequestAlert = (h: H, ctx: Ctx) =>
  ctx.model.requestFailed &&
  h.p
    .attr("role", "alert")
    .class("text-sm text-danger mb-4")
    .children(ctx.t.t("Something went wrong."));

export const Nav = (h: H, ctx: Ctx) => {
  const isFirst = ctx.steps[0] === ctx.model.step;

  return h.div
    .class(
      isFirst
        ? "flex justify-end pt-6"
        : "flex flex-col-reverse sm:grid sm:grid-cols-2 gap-3 pt-6"
    )
    .children(
      !isFirst &&
        h.button
          .attr("type", "button")
          .class("btn btn-secondary")
          .on("click", ProposeMessage.ClickedBack({ from: ctx.model.step }))
          .children(`← ${ctx.t.t("Back")}`),
      h.button
        .attr("type", "submit")
        .attr("aria-disabled", ctx.model.isBusy ? "true" : undefined)
        .class("btn btn-primary")
        .children(`${ctx.t.t("Continue")} →`)
    );
};

export const Card = (h: H, ...children: View.Input<ProposeMessage>[]) =>
  h.div
    .id("wizard-content")
    .class("card card-body max-w-2xl mx-auto")
    .children(...children);

const LoginNudge = (h: H, ctx: Ctx) =>
  !ctx.flags.account.signedIn &&
  h.div
    .class("mb-4")
    .children(
      h.h2.class("font-semibold mb-1").children(ctx.t.t("Have an account?")),
      h.p
        .class("mb-2 text-sm text-foreground-muted")
        .children(
          ctx.t.t(
            "Log in to save your details across submissions, track your proposals, and skip re-entering personal data next time."
          )
        ),
      h.a
        .attr("href", ctx.flags.loginUrl)
        .class("btn btn-primary")
        .children(ctx.t.t("Log in"))
    );

const StepForm = (
  h: H,
  ctx: Ctx,
  options: Readonly<{
    children: Children;
    step: "category" | "days" | "personal";
  }>
) =>
  h.form
    .key(`${options.step}-${String(ctx.model.formRevision)}`)
    .attrs({ id: STEP_FORM_ID, method: "post" })
    .on("submit", ({ entries }) =>
      ProposeMessage.SubmittedStep({ entries, step: options.step })
    )
    .children(options.children, Nav(h, ctx));

const StepHeading = (
  h: H,
  options: Readonly<{ intro: string; title: string }>
) => [
  h.h2.class("text-lg font-semibold mb-1").children(options.title),
  h.p.class("text-sm text-foreground-muted mb-5").children(options.intro),
];

const StepAlert = (h: H, ctx: Ctx, key: string) => {
  const [message] = errorsOf(ctx.model.errors, ctx.t, key);

  return (
    message !== undefined &&
    h.p
      .attr("role", "alert")
      .class("text-sm text-danger mb-4")
      .children(message)
  );
};

const ContactEmail = (h: H, ctx: Ctx) => {
  const { model, t } = ctx;
  const [firstError] = errorsOf(model.errors, t, "contact_email");

  return h.div.children(
    h.label
      .attr("for", "id_contact_email")
      .class("block text-sm font-medium text-foreground-secondary mb-1")
      .children(
        t.t("Contact Email"),
        " ",
        h.span.class("text-danger").attr("aria-hidden", "true").children("*"),
        " ",
        h.span.class("sr-only").children(t.t("(required)"))
      ),
    h.input
      .attrs({
        id: "id_contact_email",
        name: "contact_email",
        placeholder: t.t("Email address for notifications about this proposal"),
        required: "",
        type: "email",
        value: lastValue(model.personalDraft, "contact_email"),
      })
      .class(
        cx(
          "w-full px-4 py-2 text-sm rounded-lg border bg-bg-secondary text-foreground placeholder:text-foreground-muted focus:outline-none focus:ring-2 focus:ring-primary",
          firstError === undefined ? "border-border" : "border-danger"
        )
      ),
    firstError !== undefined &&
      h.p.class("text-sm text-danger mt-1").children(firstError),
    h.p
      .class("text-xs text-foreground-muted mt-1")
      .children(
        t.t("We'll use this email to notify you about your proposal status.")
      )
  );
};

export const PersonalStep = (h: H, ctx: Ctx) => {
  const { flags, model, t } = ctx;

  return Card(
    h,
    ProposalDescription(h, ctx),
    Stepper(h, ctx),
    LoginNudge(h, ctx),
    StepHeading(h, {
      intro: t.t(
        "Your details — private by default. An 👁 marks what attendees will see."
      ),
      title: t.t("Your Information"),
    }),
    RequestAlert(h, ctx),
    StepForm(h, ctx, {
      children: [
        h.div.class("space-y-6").children(
          ContactEmail(h, ctx),
          flags.personalFields.map((field) =>
            DynamicField(h, {
              draft: model.personalDraft,
              enhancedWriteIns: model.enhancedWriteIns,
              errors: model.errors,
              field,
              prefix: "personal",
              t,
              visibilityBadge: true,
            })
          )
        ),
      ],
      step: "personal",
    })
  );
};

export const CategoryStep = (h: H, ctx: Ctx) => {
  const { flags, model, t } = ctx;

  return Card(
    h,
    ProposalDescription(h, ctx),
    Stepper(h, ctx),
    StepHeading(h, {
      intro: t.t("Choose the type of session you want to run."),
      title: t.t("What would you like to propose?"),
    }),
    StepAlert(h, ctx, "category_id"),
    RequestAlert(h, ctx),
    flags.categories.length > 0 &&
      StepForm(h, ctx, {
        children: [
          h.div.class("space-y-3").children(
            flags.categories.map((category) =>
              h.label
                .key(String(category.id))
                .class("block cursor-pointer")
                .children(
                  h.input
                    .attrs({
                      checked: flag(model.categoryId === category.id),
                      name: "category_id",
                      type: "radio",
                      value: String(category.id),
                    })
                    .class("peer sr-only"),
                  h.div
                    .class(
                      "border-2 border-border rounded-xl p-5 transition-colors peer-checked:border-primary peer-checked:bg-primary/5 hover:border-primary/50"
                    )
                    .children(
                      h.div
                        .class("font-medium text-foreground")
                        .children(category.name),
                      category.description !== "" &&
                        h.div
                          .class("text-sm text-foreground-muted mt-0.5")
                          .children(category.description)
                    )
                )
            )
          ),
        ],
        step: "category",
      })
  );
};

const SlotToggle = (
  h: H,
  options: Readonly<{ checked: boolean; label: string; value: string }>
) =>
  h.label
    .key(options.value)
    .class(
      "inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-bg-tertiary text-sm font-medium text-foreground whitespace-nowrap cursor-pointer select-none transition-colors duration-150 hover:bg-border has-checked:bg-primary-light has-checked:text-primary"
    )
    .children(
      h.input
        .attrs({
          checked: flag(options.checked),
          id: `availability-${options.value}`,
          name: "availability",
          type: "checkbox",
          value: options.value,
        })
        .class(
          "w-4 h-4 rounded border border-border accent-primary shrink-0 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2"
        ),
      h.span.children(options.label)
    );

export const DaysStep = (h: H, ctx: Ctx) => {
  const { flags, model, t } = ctx;

  return Card(
    h,
    ProposalDescription(h, ctx),
    Stepper(h, ctx),
    StepHeading(h, {
      intro: flags.offersSlots
        ? t.t(
            "Tick every time slot that would work. The organizers pick the start time within it."
          )
        : t.t(
            "Tick every time that would work. We settle the exact hours later."
          ),
      title: t.t("When could you host?"),
    }),
    StepAlert(h, ctx, "availability"),
    RequestAlert(h, ctx),
    StepForm(h, ctx, {
      children: [
        h.div.class("space-y-5").children(
          flags.days.map((day) =>
            h.div.key(day.label).children(
              h.h3
                .class("text-sm font-medium text-foreground mb-2")
                .children(day.label),
              h.div.class("flex flex-wrap gap-2").children(
                day.slots.map((slot) =>
                  SlotToggle(h, {
                    checked: model.availability.includes(slot.value),
                    label: slot.label,
                    value: slot.value,
                  })
                )
              )
            )
          )
        ),
      ],
      step: "days",
    })
  );
};
