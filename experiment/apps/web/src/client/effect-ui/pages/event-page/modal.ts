import type { EnrollActions } from "@zagrajmy/core/enrollment/footer";
import { formatDate, shortDate } from "@zagrajmy/i18n";
import { DateTime, Option, Schema } from "effect";
import { UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";

import { cx } from "../../../../ui/cx.js";
import { Locale, translator } from "../../../../ui/i18n.js";
import type { Translator } from "../../../../ui/i18n.js";
import type { IconData } from "../../../../ui/icon.js";
import {
  arrowRightOnRectangleMini,
  calendarDaysMini,
  checkCircleMini,
  clockMini,
  exclamationCircleMini,
  mapPinMini,
  userGroupMini,
  userPlusMini,
  usersMini,
  xMarkMini,
} from "../../../../ui/icons.js";
import { enrollmentPath } from "../../../event-page/enrollment/model.js";
import type { FooterState } from "../../../event-page/enrollment/model.js";
import { SessionView } from "../../../event-page/flags.js";
import type { RosterEntry } from "../../../event-page/flags.js";
import { Icon } from "../../kit/icon.js";
import { WriteRawHtml } from "../../kit/raw-html.js";
import { Enrollment } from "./island-model.js";
import { CoverHeading, LocationCrumbs, PersonAvatar } from "./session-card.js";

export const SessionDialogMessage = UiSchema.TaggedEnum({
  ClickedClose: {},
  ClickedFooterChoice: { sessionId: Schema.Int },
});

export const SessionDialogEvents = UiSchema.TaggedEnum({
  ChoseFooter: { sessionId: Schema.Int },
  Closed: {},
});

export const SessionDialogProps = Schema.Struct({
  enrollment: Enrollment,
  locale: Locale,
  session: SessionView,
  slug: Schema.String,
  useParticipantsLabel: Schema.Boolean,
});

type Message = typeof SessionDialogMessage.Type;

type H = Html.H<Message>;

type Context = Readonly<{
  enrollment: typeof Enrollment.Type;
  slug: string;
  t: Translator;
  useParticipantsLabel: boolean;
}>;

const Fact = (h: H, glyph: IconData, children: View.Children<Message, never>) =>
  h.span
    .class("inline-flex items-center gap-1.5 min-w-0")
    .children(
      Icon(h, glyph, "size-4 shrink-0 text-foreground-muted/80"),
      children
    );

const Facts = (h: H, session: SessionView, context: Context) => {
  const { t } = context;

  return h.div
    .class("flex items-end gap-3 mb-6")
    .attr("data-session-facts", "")
    .children(
      h.div
        .class(
          "flex flex-1 min-w-0 flex-wrap items-end gap-x-5 gap-y-2 text-sm text-foreground-secondary"
        )
        .children(
          Option.isSome(session.timing) &&
            Fact(h, calendarDaysMini, [
              h.span.children(session.timing.value.when),
            ]),
          session.crumbs.length > 0 &&
            h.span
              .class("flex items-center gap-1.5 min-w-0")
              .attr("data-morph", "venue")
              .children(
                Icon(
                  h,
                  mapPinMini,
                  "size-4 shrink-0 text-foreground-muted/80 max-[400px]:hidden"
                ),
                LocationCrumbs(h, { eventSlug: context.slug, session })
              ),
          session.durationLabel !== "" &&
            Fact(h, clockMini, [
              h.span.class("sr-only").children(`${t.t("Duration")}:`),
              session.durationLabel,
            ]),
          session.minAge > 0 &&
            h.span
              .class(
                "tabular-nums",
                session.minAge >= 18 &&
                  "font-medium text-coral-700 dark:text-coral-400"
              )
              .attr(
                "title",
                `${t.t("Minimum age")}: ${session.minAge} ${t.t("years")}`
              )
              .children(
                h.span.class("sr-only").children(`${t.t("Minimum age")}:`),
                `${session.minAge}+`
              )
        )
    );
};

const participantsWord = (context: Context) =>
  context.t.tc(
    context.useParticipantsLabel
      ? "session roster taking part"
      : "session roster playing",
    "Participants"
  );

const rowClass =
  "flex items-center justify-between p-3 rounded-xl bg-warm-100 dark:bg-neutral-800";

const ConfirmedRow = (h: H, entry: RosterEntry) =>
  h.div
    .class(rowClass)
    .children(
      h.div
        .class("flex items-center gap-3")
        .children(
          PersonAvatar(h, { person: entry.person, size: "size-8" }),
          h.span
            .class("font-medium text-foreground")
            .attr("data-ph-mask", "")
            .children(entry.person.name)
        )
    );

const WaitingRow = (
  h: H,
  options: Readonly<{ entry: RosterEntry; position: number; t: Translator }>
) =>
  h.div
    .attr("data-waiting-list-row", "")
    .class(rowClass)
    .children(
      h.div.class("flex items-center gap-3").children(
        h.span
          .class(
            "w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold bg-warning-light text-warning-text"
          )
          .attr("data-waiting-position", "")
          .attr(
            "aria-label",
            `${options.t.t("Waiting list position")} ${options.position}`
          )
          .children(String(options.position)),
        h.span
          .class("font-medium text-foreground")
          .attr("data-ph-mask", "")
          .children(options.entry.person.name)
      ),
      h.div
        .class("flex items-center gap-2")
        .children(
          h.span
            .class("text-xs text-foreground-muted")
            .children(options.entry.createdLabel)
        )
    );

const RosterPopover = (h: H, session: SessionView, context: Context) => {
  const { t } = context;
  const roster = Option.getOrElse(session.roster, () => []);
  const confirmed = roster.filter((entry) => entry.status === "confirmed");
  const waiting = roster.filter((entry) => entry.status === "waiting");

  const enrolledHeading = t.tc(
    context.useParticipantsLabel
      ? "session roster taking part"
      : "session roster playing",
    "Enrolled"
  );

  return h.div
    .id(`roster-popover-${session.id}`)
    .attr("popover", "auto")
    .attr("role", "dialog")
    .attr("aria-label", participantsWord(context))
    .attr("data-roster-popover", "")
    .class("m-0 border-0 bg-transparent p-0 text-inherit overflow-visible")
    .children(
      h.div
        .class(
          "w-80 max-w-[calc(100vw-2rem)] max-h-96 overflow-y-auto rounded-xl border border-border bg-bg-secondary p-4 shadow-(--shadow-elevated)"
        )
        .children(
          h.section
            .attr("data-roster-group", "confirmed")
            .attr("hidden", session.enrolledCount === 0 ? "" : undefined)
            .children(
              h.h3
                .class("font-semibold mb-3 text-foreground-secondary")
                .children(
                  `${enrolledHeading} (`,
                  h.span
                    .attr("data-roster-count", "")
                    .children(String(session.enrolledCount)),
                  session.takesEnrollment && "/",
                  session.takesEnrollment &&
                    h.span
                      .attr("data-roster-limit", "")
                      .children(String(session.effectiveLimit)),
                  ")"
                ),
              h.div
                .class("space-y-2 mb-4")
                .attr("data-roster-list", "")
                .children(confirmed.map((entry) => ConfirmedRow(h, entry)))
            ),
          h.section
            .attr("data-roster-group", "waiting")
            .attr("hidden", session.waitingCount === 0 ? "" : undefined)
            .children(
              h.h3
                .class("font-semibold mb-3 text-foreground-secondary")
                .children(t.t("Waiting List")),
              h.div
                .class("space-y-2")
                .attr("data-roster-list", "")
                .children(
                  waiting.map((entry, index) =>
                    WaitingRow(h, { entry, position: index + 1, t })
                  )
                )
            ),
          h.div
            .class("text-center py-2 text-foreground-muted")
            .attr("data-roster-empty", "waiting")
            .attr(
              "hidden",
              session.waitingCount > 0 || session.enrolledCount === 0
                ? ""
                : undefined
            )
            .children(
              h.p.class("text-sm").children(t.t("No one on the waiting list."))
            ),
          h.div
            .class(
              "flex items-center justify-center p-4 border-2 border-dashed border-border rounded-xl"
            )
            .attr("data-roster-empty", "all")
            .attr(
              "hidden",
              session.waitingCount > 0 || session.enrolledCount > 0
                ? ""
                : undefined
            )
            .children(
              h.span
                .class("text-sm text-foreground-muted")
                .children(t.t("No participants enrolled yet."))
            )
        )
    );
};

const rosterStatus = (session: SessionView) => {
  if (session.userEnrolled) {
    return "confirmed";
  }

  return session.userWaiting ? "waiting" : "";
};

const RosterCounts = (h: H, session: SessionView) =>
  h.span
    .class(
      "font-medium tabular-nums",
      session.isFull
        ? "text-coral-700 dark:text-coral-400"
        : "text-teal-700 dark:text-teal-400"
    )
    .children(
      h.span
        .attr("data-roster-count", "")
        .children(String(session.enrolledCount)),
      "/",
      h.span
        .attr("data-roster-limit", "")
        .children(String(session.effectiveLimit))
    );

const SessionRoster = (h: H, session: SessionView, context: Context) => {
  const { t } = context;

  return h.span
    .class("relative shrink-0")
    .attr("data-roster", String(session.id))
    .attr("data-roster-enrolled", String(session.enrolledCount))
    .attr("data-roster-waiting", String(session.waitingCount))
    .attr("data-roster-status", rosterStatus(session))
    .children(
      h.button
        .attr("type", "button")
        .class(
          "inline-flex items-center gap-2 min-w-0 rounded-lg cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        )
        .attr("popovertarget", `roster-popover-${session.id}`)
        .attr("aria-haspopup", "dialog")
        .children(
          h.span.class("sr-only").children(participantsWord(context)),
          h.span
            .class("flex -space-x-2")
            .attr("data-roster-stack", "")
            .attr("aria-hidden", "true")
            .attr("hidden", session.enrolledCount === 0 ? "" : undefined)
            .children(
              session.participants.map((person) =>
                h.span
                  .class("relative shrink-0")
                  .children(PersonAvatar(h, { person, size: "size-7" }))
              )
            ),
          session.takesEnrollment && [
            h.span
              .attr("data-roster-empty-icon", "")
              .attr("aria-hidden", "true")
              .attr("hidden", session.enrolledCount > 0 ? "" : undefined)
              .children(
                Icon(h, usersMini, "size-4 shrink-0 text-foreground-muted/80")
              ),
            h.span.class("sr-only").children(`${t.t("Capacity")}:`),
            RosterCounts(h, session),
            h.span
              .class("inline-flex items-center gap-1.5")
              .attr("data-roster-waiting-block", "")
              .attr("hidden", session.waitingCount === 0 ? "" : undefined)
              .children(
                h.span
                  .class("text-foreground-muted/70")
                  .attr("aria-hidden", "true")
                  .children("·"),
                h.span
                  .class("text-warning-text")
                  .children(
                    h.span
                      .attr("data-roster-waiting-count", "")
                      .children(String(session.waitingCount)),
                    ` ${t.t("waiting")}`
                  )
              ),
          ]
        ),
      RosterPopover(h, session, context)
    );
};

const HostSection = (h: H, session: SessionView, context: Context) => {
  const hasRoster =
    session.takesEnrollment ||
    session.enrolledCount > 0 ||
    session.waitingCount > 0;

  if (session.host === "" && !hasRoster) {
    return h.text("");
  }

  return h.div
    .class("flex items-center justify-between gap-3 mb-4 flex-wrap text-sm")
    .children(
      session.host !== "" &&
        h.div.class("flex items-center gap-3 min-w-0").children(
          h.span
            .class("shrink-0 relative")
            .attr("data-morph", "avatar")
            .children(
              PersonAvatar(h, { person: session.presenter, size: "size-9" })
            ),
          h.div
            .class("flex items-center gap-x-3 gap-y-0.5 flex-wrap min-w-0")
            .children(
              h.div
                .class("font-medium text-foreground")
                .attr("data-morph", "host")
                .attr("data-ph-mask", "")
                .children(session.presenter.name)
            )
        ),
      hasRoster && SessionRoster(h, session, context)
    );
};

const Info = (h: H, session: SessionView, context: Context) =>
  h.div.attr("data-session-info", "").children(
    HostSection(h, session, context),
    Facts(h, session, context),
    session.descriptionHtml !== "" &&
      h.div.class("mb-6").children(
        h.h3
          .class("text-sm font-semibold mb-2 text-foreground-secondary")
          .attr("data-morph", "desc-label")
          .children(context.t.t("About this session")),
        h.div
          .key(`description-${session.id}`)
          .class(
            "prose prose-sm dark:prose-invert max-w-none text-foreground prose-p:text-foreground prose-p:leading-5 prose-li:leading-5"
          )
          .attr("data-session-description", "")
          .onMount(WriteRawHtml({ html: session.descriptionHtml }))
      ),
    session.fieldAnswers.length > 0 &&
      h.div
        .class("mb-6")
        .attr("data-session-fields", "")
        .children(
          h.div
            .class("space-y-4")
            .children(
              session.fieldAnswers.map((answer) =>
                h.div
                  .key(answer.name)
                  .children(
                    h.h4
                      .class(
                        "text-sm font-semibold mb-1 text-foreground-secondary"
                      )
                      .children(
                        Option.isSome(answer.icon) &&
                          Icon(h, answer.icon.value, "w-4 h-4 inline mr-1"),
                        answer.name
                      ),
                    h.div
                      .class("flex flex-wrap gap-1.5")
                      .children(
                        answer.values.map((value) =>
                          h.span
                            .key(value)
                            .class(
                              "inline-flex items-center gap-1 rounded-2xl font-medium px-2.5 py-1 text-sm bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300"
                            )
                            .children(value)
                        )
                      )
                  )
              )
            )
        )
  );

const seatFor = (context: Context, sessionId: number) =>
  Enrollment.match(context.enrollment, {
    Loading: () => Option.none<FooterState>(),
    NotAvailable: () => Option.none<FooterState>(),
    Seat: ({ state }) =>
      state.sessionId === sessionId ? Option.some(state) : Option.none(),
    SignInToEnroll: () => Option.none<FooterState>(),
  });

const SeatNote = (h: H, session: SessionView, context: Context) => {
  const settled = Option.exists(
    seatFor(context, session.id),
    (state) => state.footer.actions === null
  );

  return (
    settled &&
    (session.userEnrolled || session.userWaiting) &&
    h.p
      .class("text-sm text-foreground-secondary")
      .children(
        context.t.t(
          session.userEnrolled
            ? "You are enrolled in this session"
            : "You are on the waiting list"
        )
      )
  );
};

const ICONS: Readonly<
  Record<EnrollActions["submitIcon"] | "check-circle", IconData>
> = {
  "check-circle": checkCircleMini,
  clock: clockMini,
  "user-plus": userPlusMini,
  "x-mark": xMarkMini,
};

const BADGE_TONE: Readonly<Record<"success" | "warning", string>> = {
  success: "text-success-text",
  warning: "text-warning-text",
};

const Submit = (
  h: H,
  options: Readonly<{
    actions: EnrollActions;
    extraClass: string;
    state: FooterState;
    t: Translator;
  }>
) =>
  h.button
    .attr("type", "button")
    .class("btn text-sm", options.extraClass)
    .attr("aria-disabled", options.state.busy ? "true" : undefined)
    .on(
      "click",
      SessionDialogMessage.ClickedFooterChoice({
        sessionId: options.state.sessionId,
      })
    )
    .children(
      Icon(h, ICONS[options.actions.submitIcon], "w-4 h-4"),
      ` ${options.t.t(options.actions.submitLabel)}`
    );

const ActionsView = (
  h: H,
  options: Readonly<{
    actions: EnrollActions;
    state: FooterState;
    t: Translator;
  }>
) => {
  const { actions, state, t } = options;
  const href = enrollmentPath(state);
  const groupLabel = t.t(actions.groupLabel);
  const isPrimary = actions.submitValue === "enroll";
  const buttonClass = isPrimary ? "btn-primary" : "btn-secondary";

  return h.div.class("flex items-center gap-2.5").children(
    actions.badge !== null &&
      h.span
        .class(
          "inline-flex items-center gap-1 text-sm font-medium",
          BADGE_TONE[actions.badge.tone]
        )
        .children(
          Icon(h, ICONS[actions.badge.icon], "w-4 h-4"),
          ` ${t.t(actions.badge.label)}`
        ),
    h.div.class("flex items-center gap-1").children(
      actions.badge === null
        ? h.span.class("inline-flex items-stretch").children(
            Submit(h, {
              actions,
              extraClass: cx(
                "rounded-r-none",
                buttonClass,
                !isPrimary && "border-r-0"
              ),
              state,
              t,
            }),
            isPrimary
              ? h.span.class(
                  "w-px before:block before:top-0 before:-bottom-0.5 relative before:absolute before:inset-0 after:block after:absolute after:inset-0 after:top-0 after:z-10 after:bg-[hsl(9,90%,69%)] before:bg-[#C54B2F]"
                )
              : h.span.class(
                  "after:content-[''] after:block after:w-px after:h-[calc(100%+2px)] after:bg-border/80"
                ),
            h.a
              .attr("href", href)
              .class("btn text-sm rounded-l-none border-l-0", buttonClass)
              .attr("title", groupLabel)
              .children(t.t("with others"))
          )
        : [
            Submit(h, { actions, extraClass: "btn-secondary", state, t }),
            h.a
              .attr("href", href)
              .class("btn btn-secondary text-sm px-2.5")
              .attr("title", groupLabel)
              .children(
                Icon(h, userGroupMini, "w-4 h-4"),
                h.span.class("sr-only").children(groupLabel)
              ),
          ]
    )
  );
};

const OpensView = (
  h: H,
  options: Readonly<{
    opensAt: DateTime.Utc;
    state: FooterState;
    t: Translator;
  }>
) => {
  const { t } = options;
  const iso = DateTime.formatIso(options.opensAt);
  const describedBy = `enroll-opens-${options.state.sessionId}`;

  return h.div.class("flex items-center gap-2.5").children(
    h.span
      .id(describedBy)
      .class("text-xs text-right text-foreground-muted")
      .children(
        t.t("Your enrollment opens %(day)s at %(time)s", {
          day: shortDate(t.locale, iso),
          time: formatDate({ format: "G:i", locale: t.locale, value: iso }),
        })
      ),
    h.button
      .attr("type", "button")
      .class("btn btn-primary text-sm")
      .disabled(true)
      .attr("aria-describedby", describedBy)
      .children(Icon(h, userPlusMini, "w-4 h-4"), ` ${t.t("Enroll")}`)
  );
};

const hasFooter = (state: FooterState) =>
  state.footer.actions !== null ||
  state.footer.opensAt !== null ||
  state.notice !== "" ||
  state.error !== "";

const FooterActions = (h: H, state: FooterState, t: Translator) => {
  const { actions, opensAt } = state.footer;

  return h.div
    .id(`enroll-actions-${state.sessionId}`)
    .class("flex flex-col items-end gap-1.5")
    .children(
      state.error !== "" &&
        h.p
          .class("text-xs text-danger-text flex items-center gap-1 text-right")
          .attr("role", "alert")
          .attr("aria-live", "assertive")
          .children(
            Icon(h, exclamationCircleMini, "w-3.5 h-3.5 shrink-0"),
            h.span.children(state.error)
          ),
      state.notice !== "" &&
        h.p
          .class(
            "text-xs text-foreground-muted flex items-center gap-1 text-right"
          )
          .attr("role", "status")
          .attr("aria-live", "polite")
          .children(
            Icon(h, checkCircleMini, "w-3.5 h-3.5 shrink-0"),
            h.span.children(state.notice)
          ),
      opensAt !== null && OpensView(h, { opensAt, state, t }),
      actions !== null && ActionsView(h, { actions, state, t })
    );
};

const footerClass =
  "modal-footer-lg px-6 pt-4 flex items-center justify-between gap-2 border-t border-border shrink-0 bg-bg-secondary";

const Footer = (h: H, session: SessionView, context: Context) =>
  Enrollment.match(context.enrollment, {
    Loading: () => h.text(""),
    NotAvailable: () => h.text(""),
    Seat: ({ state }) =>
      hasFooter(state)
        ? h.div
            .class(footerClass)
            .attr("data-morph", "footer")
            .attr("data-session-footer", String(session.id))
            .children(
              h.div.class("btn-strip-compact"),
              h.div
                .class("flex items-center gap-2")
                .children(FooterActions(h, state, context.t))
            )
        : h.text(""),
    SignInToEnroll: ({ href }) =>
      h.div
        .class(footerClass)
        .attr("data-morph", "footer")
        .attr("data-session-footer", String(session.id))
        .children(
          h.div.class("btn-strip-compact"),
          h.div.class("flex items-center gap-2").children(
            h.a
              .attr("href", href)
              .class("btn btn-primary text-sm")
              .children(
                Icon(h, arrowRightOnRectangleMini, "w-4 h-4"),
                ` ${context.t.t("Login to Enroll")}`
              )
          )
        ),
  });

const CloseButton = (
  h: H,
  options: Readonly<{ onCover: boolean; sessionId: number; t: Translator }>
) =>
  h.button
    .attr("type", "button")
    .class(
      "icon-btn icon-btn-clear size-11 shrink-0 justify-center",
      options.onCover &&
        "text-white hover:text-white hover:bg-white/15 drop-shadow-[0_1px_2px_rgba(0,0,0,0.7)]"
    )
    .attr("data-modal-close", `session-${options.sessionId}`)
    .attr("aria-label", options.t.t("Close"))
    .on("click", SessionDialogMessage.ClickedClose())
    .children(Icon(h, xMarkMini, "w-5 h-5"));

const Body = (h: H, session: SessionView, context: Context) =>
  h.div
    .class("scrollview-fade scrollview-fade-y-12 px-6 py-4 text-foreground")
    .children(Info(h, session, context), SeatNote(h, session, context));

const Content = (h: H, session: SessionView, context: Context) => {
  const titleId = `session-${session.id}-title`;

  if (session.coverUrl !== "") {
    return h.div
      .key(`scroll-${session.id}`)
      .class(
        "@container flex-auto min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] has-[>[data-session-body][hidden]]:flex-none"
      )
      .attr("data-session-scroll", "")
      .children(
        CoverHeading(h, {
          closeButton: CloseButton(h, {
            onCover: true,
            sessionId: session.id,
            t: context.t,
          }),
          extraClass:
            "min-h-[max(min(13rem,30dvh,(100cqw_-_0.5rem)*9/16),100cqw/6)]",
          headingId: titleId,
          title: session.title,
          url: session.coverUrl,
        }),
        h.div
          .attr("data-session-body", String(session.id))
          .children(Body(h, session, context))
      );
  }

  return h.div
    .key(`plain-${session.id}`)
    .class("contents")
    .children(
      h.div
        .class(
          "px-6 py-4 border-b border-border flex items-center justify-between shrink-0"
        )
        .children(
          h.h3
            .id(titleId)
            .class(
              "min-w-0 wrap-break-word text-lg font-semibold text-foreground"
            )
            .attr("data-morph", "title")
            .children(session.title),
          CloseButton(h, {
            onCover: false,
            sessionId: session.id,
            t: context.t,
          })
        ),
      h.div
        .class(
          "flex-auto min-h-0 overflow-y-auto [-webkit-overflow-scrolling:touch]"
        )
        .attr("data-session-body", String(session.id))
        .children(Body(h, session, context))
    );
};

export const SessionDialog = Html.component({
  events: SessionDialogEvents,
  message: SessionDialogMessage,
  model: Schema.Struct({}),
  name: "SessionDialog",
  props: SessionDialogProps,
}).make({
  init: () => ({}),
  update: {
    ClickedClose: ($) => $.emit(SessionDialogEvents.Closed()),
    ClickedFooterChoice: ($, { sessionId }) =>
      $.emit(SessionDialogEvents.ChoseFooter({ sessionId })),
  },
  view: (h) => {
    const { props } = h;

    const context = {
      enrollment: props.enrollment,
      slug: props.slug,
      t: translator(props.locale),
      useParticipantsLabel: props.useParticipantsLabel,
    };

    return h.div
      .class("contents")
      .children(
        Content(h, props.session, context),
        Footer(h, props.session, context)
      );
  },
});
