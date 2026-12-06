import type { FieldAnswer } from "@zagrajmy/core/contracts";
import { Predicate } from "effect";
import type { View } from "effect/ui";

import { cx } from "../../../ui/cx.js";
import type { Translator } from "../../../ui/i18n.js";
import { lockClosedMini } from "../../../ui/icons.js";
import type { FieldView } from "../../propose/flags.js";
import { Icon } from "../kit/icon.js";
import { RichBlock, eyeMini } from "./fields.js";
import type { H } from "./fields.js";
import { ProposeMessage } from "./message.js";
import { Card, ProposalDescription, RequestAlert, Stepper } from "./steps.js";
import type { Ctx } from "./steps.js";

type Row = Readonly<{ field: FieldView; value: FieldAnswer }>;

const displayValue = (t: Translator, field: FieldView, value: FieldAnswer) => {
  if (Predicate.isBoolean(value)) {
    return value ? t.t("Yes") : t.t("No");
  }

  const labels = new Map(
    field.options.map((option) => [option.value, option.label])
  );

  const shown = (raw: string) => labels.get(raw) ?? raw;

  return Predicate.isString(value) ? shown(value) : value.map(shown).join(", ");
};

const answered = (
  fields: readonly FieldView[],
  answers: Readonly<Record<string, FieldAnswer>>,
  prefix: string
): readonly Row[] =>
  fields.flatMap((field) => {
    const value = answers[`${prefix}_${field.slug}`];

    if (value === undefined) {
      return [];
    }

    const present =
      Predicate.isBoolean(value) ||
      (Predicate.isString(value) ? value !== "" : value.length > 0);

    return present ? [{ field, value }] : [];
  });

const VisibilityHeader = (
  h: H,
  ctx: Ctx,
  options: Readonly<{ isFirst: boolean; isPublic: boolean }>
) =>
  h.div
    .class(
      cx(
        "flex items-center gap-2 text-xs font-medium mb-2",
        !options.isFirst && "mt-4",
        options.isPublic ? "text-success-text" : "text-foreground-muted"
      )
    )
    .children(
      Icon(h, options.isPublic ? eyeMini : lockClosedMini, "w-3.5 h-3.5"),
      options.isPublic
        ? ctx.t.t("Public information")
        : ctx.t.t("For organizers")
    );

const Term = (
  h: H,
  label: View.Children<ProposeMessage, never>,
  value: View.Children<ProposeMessage, never>
) =>
  h.div.children(
    h.dt.class("text-xs text-foreground-muted").children(label),
    h.dd.class("text-foreground").children(value)
  );

const FieldTerms = (
  h: H,
  ctx: Ctx,
  options: Readonly<{ rows: readonly Row[]; withIcon: boolean }>
) =>
  options.rows.map(({ field, value }) =>
    Term(
      h,
      [
        options.withIcon &&
          field.icon !== null &&
          Icon(
            h,
            field.icon,
            "w-3.5 h-3.5 inline mr-0.5 text-foreground-muted"
          ),
        field.question,
      ],
      [displayValue(ctx.t, field, value)]
    )
  );

const Box = (h: H, ...children: View.Input<ProposeMessage>[]) =>
  h.div.class("border border-border rounded-2xl p-5").children(...children);

const BoxTitle = (h: H, text: string, spacing = "mb-2") =>
  h.h3
    .class(`text-sm font-medium text-foreground-muted ${spacing}`)
    .children(text);

const reviewFacts = (ctx: Ctx) => {
  const { flags, model } = ctx;
  const details = model.acceptedDetails?.details;
  const personal = model.acceptedPersonal;

  const sessionRows = answered(
    ctx.category?.sessionFields ?? [],
    details?.answers ?? {},
    "session"
  );

  const personalRows = answered(
    flags.personalFields,
    personal?.answers ?? {},
    "personal"
  );

  return {
    category: ctx.category,
    contactEmail: personal?.contactEmail ?? "",
    details,
    durationLabel:
      ctx.category?.durations.find(
        (choice) => choice.value === details?.duration
      )?.label ?? "",
    privatePersonal: personalRows.filter((row) => !row.field.isPublic),
    privateSession: sessionRows.filter((row) => !row.field.isPublic),
    publicPersonal: personalRows.filter((row) => row.field.isPublic),
    publicSession: sessionRows.filter((row) => row.field.isPublic),
    selectedDays: flags.days
      .map((day) => ({
        ...day,
        slots: day.slots.filter((slot) =>
          model.availability.includes(slot.value)
        ),
      }))
      .filter((day) => day.slots.length > 0),
  };
};

type Facts = ReturnType<typeof reviewFacts>;

type Details = NonNullable<Facts["details"]>;

const SessionBox = (
  h: H,
  ctx: Ctx,
  options: Readonly<{ details: Details; facts: Facts }>
) => {
  const { details, facts } = options;
  const { t } = ctx;

  return Box(
    h,
    BoxTitle(h, t.tc("proposal review heading", "Session")),
    VisibilityHeader(h, ctx, { isFirst: true, isPublic: true }),
    h.dl.class("space-y-2").children(
      Term(h, [t.t("Presenter name")], [details.facilitatorName]),
      Term(h, [t.t("Title")], [details.title]),
      details.description !== "" &&
        h.div.children(
          h.dt
            .class("text-xs text-foreground-muted")
            .children(t.t("Description")),
          RichBlock(h, {
            className:
              "prose prose-sm dark:prose-invert max-w-none text-foreground prose-p:text-foreground",
            html: ctx.model.descriptionHtml,
            key: "review-description",
          })
        ),
      Term(
        h,
        [t.t("Max participants")],
        [
          details.participantsLimit
            ? String(details.participantsLimit)
            : t.t("No limit"),
        ]
      ),
      Term(
        h,
        [t.t("Minimum age")],
        [details.minAge ? `${String(details.minAge)}+` : t.t("All ages")]
      ),
      facts.durationLabel !== "" &&
        Term(h, [t.t("Duration")], [facts.durationLabel]),
      FieldTerms(h, ctx, { rows: facts.publicSession, withIcon: true })
    ),
    facts.privateSession.length > 0 && [
      VisibilityHeader(h, ctx, { isFirst: false, isPublic: false }),
      h.dl
        .class("space-y-2")
        .children(
          FieldTerms(h, ctx, { rows: facts.privateSession, withIcon: true })
        ),
    ]
  );
};

const PersonalBox = (h: H, ctx: Ctx, facts: Facts) =>
  Box(
    h,
    BoxTitle(h, ctx.t.t("Your Information")),
    facts.publicPersonal.length > 0 && [
      VisibilityHeader(h, ctx, { isFirst: true, isPublic: true }),
      h.dl
        .class("space-y-2")
        .children(
          FieldTerms(h, ctx, { rows: facts.publicPersonal, withIcon: false })
        ),
    ],
    VisibilityHeader(h, ctx, {
      isFirst: facts.publicPersonal.length === 0,
      isPublic: false,
    }),
    h.dl
      .class("space-y-2")
      .children(
        facts.contactEmail !== "" &&
          h.div.children(
            h.dt
              .class("text-xs text-foreground-muted")
              .children(ctx.t.t("Contact Email")),
            h.dd
              .class("text-foreground")
              .attr("data-ph-mask", "")
              .children(facts.contactEmail)
          ),
        FieldTerms(h, ctx, { rows: facts.privatePersonal, withIcon: false })
      )
  );

const DaysBox = (h: H, ctx: Ctx, facts: Facts) =>
  facts.selectedDays.length > 0 &&
  Box(
    h,
    BoxTitle(h, ctx.t.t("When you could host"), "mb-3"),
    h.div
      .class("space-y-4")
      .children(
        facts.selectedDays.map((day) =>
          h.div
            .key(day.label)
            .children(
              h.h4
                .class("text-xs font-medium text-foreground mb-2")
                .children(day.label),
              h.div
                .class("flex flex-wrap gap-2")
                .children(
                  day.slots.map((slot) =>
                    h.span
                      .key(slot.value)
                      .class(
                        "inline-block border-2 border-primary bg-primary/5 rounded-full px-4 py-2 text-sm text-foreground min-w-[44px] text-center"
                      )
                      .children(slot.label)
                  )
                )
            )
        )
      )
  );

const SubmitForm = (h: H, ctx: Ctx) =>
  h.form
    .attr("method", "post")
    .on("submit", ProposeMessage.ClickedSubmitProposal())
    .children(
      h.div
        .class("flex flex-col-reverse sm:grid sm:grid-cols-2 gap-3 pt-6")
        .children(
          h.button
            .attr("type", "button")
            .class("btn btn-secondary")
            .on("click", ProposeMessage.ClickedBack({ from: "review" }))
            .children(`← ${ctx.t.t("Back")}`),
          h.button
            .attr("type", "submit")
            .attr("aria-disabled", ctx.model.isBusy ? "true" : undefined)
            .class("btn btn-primary")
            .children(ctx.t.t("Submit Proposal"))
        )
    );

export const ReviewStep = (h: H, ctx: Ctx) => {
  const { t } = ctx;
  const facts = reviewFacts(ctx);
  const { details } = facts;

  return Card(
    h,
    ProposalDescription(h, ctx),
    Stepper(h, ctx),
    details !== undefined &&
      h.div.children(
        h.h2
          .class("text-lg font-semibold mb-1")
          .children(t.t("Review & Submit")),
        h.p
          .class("text-sm text-foreground-muted mb-5")
          .children(t.t("Please review your proposal before submitting.")),
        RequestAlert(h, ctx),
        h.div
          .class("space-y-4 break-words")
          .children(
            facts.category !== null &&
              Box(
                h,
                BoxTitle(h, t.t("Category")),
                h.p.class("text-foreground").children(facts.category.name)
              ),
            SessionBox(h, ctx, { details, facts }),
            PersonalBox(h, ctx, facts),
            DaysBox(h, ctx, facts)
          ),
        SubmitForm(h, ctx)
      )
  );
};
