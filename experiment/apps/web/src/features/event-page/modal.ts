import { Option } from "effect";
import type { Html, HtmlBuilder } from "foldkit/html";

import { EnrollmentActions } from "../../client/event-page/enrollment-slot.js";
import type {
  RosterEntry,
  SessionView,
} from "../../client/event-page/flags.js";
import { EventPageMessage } from "../../client/event-page/message.js";
import type { EventPageModel } from "../../client/event-page/model.js";
import { avatar } from "../../ui/avatar.js";
import { coverHeading } from "../../ui/cover.js";
import { cx } from "../../ui/cx.js";
import { icon } from "../../ui/icon.js";
import {
  arrowRightOnRectangleMini,
  calendarDaysMini,
  clockMini,
  mapPinMini,
  usersMini,
  xMarkMini,
} from "../../ui/icons.js";
import type { PageContext } from "../page-context.js";
import {
  enrollmentFooterActions,
  hasEnrollmentFooter,
  seatNote,
} from "./enrollment-footer.js";
import { locationCrumbs } from "./session-card.js";

type H = HtmlBuilder<EventPageMessage>;

const fact = (
  glyph: typeof clockMini,
  children: readonly (Html | string)[],
  h: H
) =>
  h.span(
    [h.Class("inline-flex items-center gap-1.5 min-w-0")],
    [
      icon(glyph, { class: "size-4 shrink-0 text-foreground-muted/80" }, h),
      ...children,
    ]
  );

const facts = (
  model: EventPageModel,
  session: SessionView,
  context: PageContext,
  h: H
) => {
  const { translator } = context;

  return h.div(
    [
      h.Class("flex items-end gap-3 mb-6"),
      h.DataAttribute("session-facts", ""),
    ],
    [
      h.div(
        [
          h.Class(
            "flex flex-1 min-w-0 flex-wrap items-end gap-x-5 gap-y-2 text-sm text-foreground-secondary"
          ),
        ],
        [
          Option.match(session.timing, {
            onNone: () => h.empty,
            onSome: (timing) =>
              fact(calendarDaysMini, [h.span([], [timing.when])], h),
          }),
          session.crumbs.length === 0
            ? h.empty
            : h.span(
                [
                  h.Class("flex items-center gap-1.5 min-w-0"),
                  h.DataAttribute("morph", "venue"),
                ],
                [
                  icon(
                    mapPinMini,
                    {
                      class:
                        "size-4 shrink-0 text-foreground-muted/80 max-[400px]:hidden",
                    },
                    h
                  ),
                  locationCrumbs({ eventSlug: model.hero.slug, session }, h),
                ]
              ),
          session.durationLabel === ""
            ? h.empty
            : fact(
                clockMini,
                [
                  h.span(
                    [h.Class("sr-only")],
                    [`${translator.t("Duration")}:`]
                  ),
                  session.durationLabel,
                ],
                h
              ),
          session.minAge > 0
            ? h.span(
                [
                  h.Class(
                    cx(
                      "tabular-nums",
                      session.minAge >= 18 &&
                        "font-medium text-coral-700 dark:text-coral-400"
                    )
                  ),
                  h.Title(
                    `${translator.t("Minimum age")}: ${session.minAge} ${translator.t("years")}`
                  ),
                ],
                [
                  h.span(
                    [h.Class("sr-only")],
                    [`${translator.t("Minimum age")}:`]
                  ),
                  `${session.minAge}+`,
                ]
              )
            : h.empty,
        ]
      ),
    ]
  );
};

const participantsWord = (model: EventPageModel, context: PageContext) =>
  context.translator.tc(
    model.hero.useParticipantsLabel
      ? "session roster taking part"
      : "session roster playing",
    "Participants"
  );

const rosterConfirmedRow = (entry: RosterEntry, context: PageContext, h: H) =>
  h.div(
    [
      h.Class(
        "flex items-center justify-between p-3 rounded-xl bg-warm-100 dark:bg-neutral-800"
      ),
    ],
    [
      h.div(
        [h.Class("flex items-center gap-3")],
        [
          avatar(
            {
              person: entry.person,
              size: "size-8",
              translator: context.translator,
            },
            h
          ),
          h.span(
            [
              h.Class("font-medium text-foreground"),
              h.DataAttribute("ph-mask", ""),
            ],
            [entry.person.name]
          ),
        ]
      ),
    ]
  );

const rosterWaitingRow = (
  options: Readonly<{ entry: RosterEntry; position: number }>,
  context: PageContext,
  h: H
) =>
  h.div(
    [
      h.DataAttribute("waiting-list-row", ""),
      h.Class(
        "flex items-center justify-between p-3 rounded-xl bg-warm-100 dark:bg-neutral-800"
      ),
    ],
    [
      h.div(
        [h.Class("flex items-center gap-3")],
        [
          h.span(
            [
              h.Class(
                "w-8 h-8 rounded-full flex items-center justify-center text-xs font-semibold bg-warning-light text-warning-text"
              ),
              h.DataAttribute("waiting-position", ""),
              h.AriaLabel(
                `${context.translator.t("Waiting list position")} ${options.position}`
              ),
            ],
            [String(options.position)]
          ),
          h.span(
            [
              h.Class("font-medium text-foreground"),
              h.DataAttribute("ph-mask", ""),
            ],
            [options.entry.person.name]
          ),
        ]
      ),
      h.div(
        [h.Class("flex items-center gap-2")],
        [
          h.span(
            [h.Class("text-xs text-foreground-muted")],
            [options.entry.createdLabel]
          ),
        ]
      ),
    ]
  );

const rosterCounts = (session: SessionView, h: H) => [
  h.span(
    [
      h.Class(
        cx(
          "font-medium tabular-nums",
          session.isFull
            ? "text-coral-700 dark:text-coral-400"
            : "text-teal-700 dark:text-teal-400"
        )
      ),
    ],
    [
      h.span(
        [h.DataAttribute("roster-count", "")],
        [String(session.enrolledCount)]
      ),
      "/",
      h.span(
        [h.DataAttribute("roster-limit", "")],
        [String(session.effectiveLimit)]
      ),
    ]
  ),
];

const rosterPopover = (
  model: EventPageModel,
  session: SessionView,
  context: PageContext,
  h: H
) => {
  const { translator } = context;
  const roster = Option.getOrElse(session.roster, () => []);
  const confirmed = roster.filter((entry) => entry.status === "confirmed");
  const waiting = roster.filter((entry) => entry.status === "waiting");

  const enrolledHeading = translator.tc(
    model.hero.useParticipantsLabel
      ? "session roster taking part"
      : "session roster playing",
    "Enrolled"
  );

  return h.div(
    [
      h.Id(`roster-popover-${session.id}`),
      h.Popover("auto"),
      h.Role("dialog"),
      h.AriaLabel(participantsWord(model, context)),
      h.DataAttribute("roster-popover", ""),
      h.Class("m-0 border-0 bg-transparent p-0 text-inherit overflow-visible"),
    ],
    [
      h.div(
        [
          h.Class(
            "w-80 max-w-[calc(100vw-2rem)] max-h-96 overflow-y-auto rounded-xl border border-border bg-bg-secondary p-4 shadow-(--shadow-elevated)"
          ),
        ],
        [
          h.section(
            [
              h.DataAttribute("roster-group", "confirmed"),
              h.Hidden(session.enrolledCount === 0),
            ],
            [
              h.h3(
                [h.Class("font-semibold mb-3 text-foreground-secondary")],
                [
                  `${enrolledHeading} (`,
                  h.span(
                    [h.DataAttribute("roster-count", "")],
                    [String(session.enrolledCount)]
                  ),
                  ...(session.takesEnrollment
                    ? [
                        "/",
                        h.span(
                          [h.DataAttribute("roster-limit", "")],
                          [String(session.effectiveLimit)]
                        ),
                      ]
                    : []),
                  ")",
                ]
              ),
              h.div(
                [h.Class("space-y-2 mb-4"), h.DataAttribute("roster-list", "")],
                confirmed.map((entry) => rosterConfirmedRow(entry, context, h))
              ),
            ]
          ),
          h.section(
            [
              h.DataAttribute("roster-group", "waiting"),
              h.Hidden(session.waitingCount === 0),
            ],
            [
              h.h3(
                [h.Class("font-semibold mb-3 text-foreground-secondary")],
                [translator.t("Waiting List")]
              ),
              h.div(
                [h.Class("space-y-2"), h.DataAttribute("roster-list", "")],
                waiting.map((entry, index) =>
                  rosterWaitingRow({ entry, position: index + 1 }, context, h)
                )
              ),
            ]
          ),
          h.div(
            [
              h.Class("text-center py-2 text-foreground-muted"),
              h.DataAttribute("roster-empty", "waiting"),
              h.Hidden(session.waitingCount > 0 || session.enrolledCount === 0),
            ],
            [
              h.p(
                [h.Class("text-sm")],
                [translator.t("No one on the waiting list.")]
              ),
            ]
          ),
          h.div(
            [
              h.Class(
                "flex items-center justify-center p-4 border-2 border-dashed border-border rounded-xl"
              ),
              h.DataAttribute("roster-empty", "all"),
              h.Hidden(session.waitingCount > 0 || session.enrolledCount > 0),
            ],
            [
              h.span(
                [h.Class("text-sm text-foreground-muted")],
                [translator.t("No participants enrolled yet.")]
              ),
            ]
          ),
        ]
      ),
    ]
  );
};

const rosterStatus = (session: SessionView) => {
  if (session.userEnrolled) {
    return "confirmed";
  }

  return session.userWaiting ? "waiting" : "";
};

const sessionRoster = (
  model: EventPageModel,
  session: SessionView,
  context: PageContext,
  h: H
) => {
  const { translator } = context;
  const status = rosterStatus(session);

  return h.span(
    [
      h.Class("relative shrink-0"),
      h.DataAttribute("roster", String(session.id)),
      h.DataAttribute("roster-enrolled", String(session.enrolledCount)),
      h.DataAttribute("roster-waiting", String(session.waitingCount)),
      h.DataAttribute("roster-status", status),
    ],
    [
      h.button(
        [
          h.Type("button"),
          h.Class(
            "inline-flex items-center gap-2 min-w-0 rounded-lg cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          ),
          h.Popovertarget(`roster-popover-${session.id}`),
          h.AriaHasPopup("dialog"),
        ],
        [
          h.span([h.Class("sr-only")], [participantsWord(model, context)]),
          h.span(
            [
              h.Class("flex -space-x-2"),
              h.DataAttribute("roster-stack", ""),
              h.AriaHidden(true),
              h.Hidden(session.enrolledCount === 0),
            ],
            session.participants.map((person) =>
              h.span(
                [h.Class("relative shrink-0")],
                [avatar({ person, size: "size-7", translator }, h)]
              )
            )
          ),
          ...(session.takesEnrollment
            ? [
                h.span(
                  [
                    h.DataAttribute("roster-empty-icon", ""),
                    h.AriaHidden(true),
                    h.Hidden(session.enrolledCount > 0),
                  ],
                  [
                    icon(
                      usersMini,
                      { class: "size-4 shrink-0 text-foreground-muted/80" },
                      h
                    ),
                  ]
                ),
                h.span([h.Class("sr-only")], [`${translator.t("Capacity")}:`]),
                ...rosterCounts(session, h),
                h.span(
                  [
                    h.Class("inline-flex items-center gap-1.5"),
                    h.DataAttribute("roster-waiting-block", ""),
                    h.Hidden(session.waitingCount === 0),
                  ],
                  [
                    h.span(
                      [h.Class("text-foreground-muted/70"), h.AriaHidden(true)],
                      ["·"]
                    ),
                    h.span(
                      [h.Class("text-warning-text")],
                      [
                        h.span(
                          [h.DataAttribute("roster-waiting-count", "")],
                          [String(session.waitingCount)]
                        ),
                        ` ${translator.t("waiting")}`,
                      ]
                    ),
                  ]
                ),
              ]
            : []),
        ]
      ),
      rosterPopover(model, session, context, h),
    ]
  );
};

const hostSection = (
  model: EventPageModel,
  session: SessionView,
  context: PageContext,
  h: H
) => {
  const hasRoster =
    session.takesEnrollment ||
    session.enrolledCount > 0 ||
    session.waitingCount > 0;

  if (session.host === "" && !hasRoster) {
    return h.empty;
  }

  return h.div(
    [h.Class("flex items-center justify-between gap-3 mb-4 flex-wrap text-sm")],
    [
      session.host === ""
        ? h.empty
        : h.div(
            [h.Class("flex items-center gap-3 min-w-0")],
            [
              h.span(
                [
                  h.Class("shrink-0 relative"),
                  h.DataAttribute("morph", "avatar"),
                ],
                [
                  avatar(
                    {
                      person: session.presenter,
                      size: "size-9",
                      translator: context.translator,
                    },
                    h
                  ),
                ]
              ),
              h.div(
                [
                  h.Class(
                    "flex items-center gap-x-3 gap-y-0.5 flex-wrap min-w-0"
                  ),
                ],
                [
                  h.div(
                    [
                      h.Class("font-medium text-foreground"),
                      h.DataAttribute("morph", "host"),
                      h.DataAttribute("ph-mask", ""),
                    ],
                    [session.presenter.name]
                  ),
                ]
              ),
            ]
          ),
      hasRoster ? sessionRoster(model, session, context, h) : h.empty,
    ]
  );
};

const info = (
  model: EventPageModel,
  session: SessionView,
  context: PageContext,
  h: H
) =>
  h.div(
    [h.DataAttribute("session-info", "")],
    [
      hostSection(model, session, context, h),
      facts(model, session, context, h),
      session.descriptionHtml === ""
        ? h.empty
        : h.div(
            [h.Class("mb-6")],
            [
              h.h3(
                [
                  h.Class(
                    "text-sm font-semibold mb-2 text-foreground-secondary"
                  ),
                  h.DataAttribute("morph", "desc-label"),
                ],
                [context.translator.t("About this session")]
              ),
              h.div(
                [
                  h.Class(
                    "prose prose-sm dark:prose-invert max-w-none text-foreground prose-p:text-foreground prose-p:leading-5 prose-li:leading-5"
                  ),
                  h.DataAttribute("session-description", ""),
                  h.InnerHTML(session.descriptionHtml),
                ],
                []
              ),
            ]
          ),
      session.fieldAnswers.length === 0
        ? h.empty
        : h.div(
            [h.Class("mb-6"), h.DataAttribute("session-fields", "")],
            [
              h.div(
                [h.Class("space-y-4")],
                session.fieldAnswers.map((answer) =>
                  h.div(
                    [h.Key(answer.name)],
                    [
                      h.h4(
                        [
                          h.Class(
                            "text-sm font-semibold mb-1 text-foreground-secondary"
                          ),
                        ],
                        [
                          Option.match(answer.icon, {
                            onNone: () => h.empty,
                            onSome: (answerIcon) =>
                              icon(
                                answerIcon,
                                {
                                  class: "w-4 h-4 inline mr-1",
                                },
                                h
                              ),
                          }),
                          answer.name,
                        ]
                      ),
                      h.div(
                        [h.Class("flex flex-wrap gap-1.5")],
                        answer.values.map((value) =>
                          h.span(
                            [
                              h.Key(value),
                              h.Class(
                                "inline-flex items-center gap-1 rounded-2xl font-medium px-2.5 py-1 text-sm bg-warm-200/80 dark:bg-neutral-700 text-warm-700 dark:text-neutral-300"
                              ),
                            ],
                            [value]
                          )
                        )
                      ),
                    ]
                  )
                )
              ),
            ]
          ),
    ]
  );

const footer = (
  model: EventPageModel,
  session: SessionView,
  context: PageContext,
  h: H
) =>
  EnrollmentActions.match(model.enrollment, {
    Loading: () => h.empty,
    NotAvailable: () => h.empty,
    Seat: ({ state }) =>
      hasEnrollmentFooter(state)
        ? h.div(
            [
              h.Class(
                "modal-footer-lg px-6 pt-4 flex items-center justify-between gap-2 border-t border-border shrink-0 bg-bg-secondary"
              ),
              h.DataAttribute("morph", "footer"),
              h.DataAttribute("session-footer", String(session.id)),
            ],
            [
              h.div([h.Class("btn-strip-compact")], []),
              h.div(
                [h.Class("flex items-center gap-2")],
                [enrollmentFooterActions(state, context.translator, h)]
              ),
            ]
          )
        : h.empty,
    SignInToEnroll: ({ href }) =>
      h.div(
        [
          h.Class(
            "modal-footer-lg px-6 pt-4 flex items-center justify-between gap-2 border-t border-border shrink-0 bg-bg-secondary"
          ),
          h.DataAttribute("morph", "footer"),
          h.DataAttribute("session-footer", String(session.id)),
        ],
        [
          h.div([h.Class("btn-strip-compact")], []),
          h.div(
            [h.Class("flex items-center gap-2")],
            [
              h.a(
                [h.Href(href), h.Class("btn btn-primary text-sm")],
                [
                  icon(arrowRightOnRectangleMini, { class: "w-4 h-4" }, h),
                  ` ${context.translator.t("Login to Enroll")}`,
                ]
              ),
            ]
          ),
        ]
      ),
  });

const closeButton = (
  options: Readonly<{ onCover: boolean; sessionId: number }>,
  context: PageContext,
  h: H
) =>
  h.button(
    [
      h.Type("button"),
      h.Class(
        cx(
          "icon-btn icon-btn-clear size-11 shrink-0 justify-center",
          options.onCover &&
            "text-white hover:text-white hover:bg-white/15 drop-shadow-[0_1px_2px_rgba(0,0,0,0.7)]"
        )
      ),
      h.DataAttribute("modal-close", `session-${options.sessionId}`),
      h.AriaLabel(context.translator.t("Close")),
      h.OnClick(EventPageMessage.ClosedSessionDialog()),
    ],
    [icon(xMarkMini, { class: "w-5 h-5" }, h)]
  );

const sessionBody = (
  model: EventPageModel,
  session: SessionView,
  context: PageContext,
  h: H
) =>
  h.div(
    [h.Class("scrollview-fade scrollview-fade-y-12 px-6 py-4 text-foreground")],
    [info(model, session, context, h), seatNote(model, session, context, h)]
  );

const sessionContent = (
  model: EventPageModel,
  session: SessionView,
  context: PageContext,
  h: H
) => {
  const titleId = `session-${session.id}-title`;

  if (session.coverUrl !== "") {
    return h.div(
      [
        h.Key(`scroll-${session.id}`),
        h.Class(
          "@container flex-auto min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] has-[>[data-session-body][hidden]]:flex-none"
        ),
        h.DataAttribute("session-scroll", ""),
      ],
      [
        coverHeading(
          {
            close: closeButton(
              { onCover: true, sessionId: session.id },
              context,
              h
            ),
            extraClass:
              "min-h-[max(min(13rem,30dvh,(100cqw_-_0.5rem)*9/16),100cqw/6)]",
            headingId: titleId,
            title: session.title,
            url: session.coverUrl,
          },
          h
        ),
        h.div(
          [h.DataAttribute("session-body", String(session.id))],
          [sessionBody(model, session, context, h)]
        ),
      ]
    );
  }

  return h.div(
    [h.Key(`plain-${session.id}`), h.Class("contents")],
    [
      h.div(
        [
          h.Class(
            "px-6 py-4 border-b border-border flex items-center justify-between shrink-0"
          ),
        ],
        [
          h.h3(
            [
              h.Id(titleId),
              h.Class(
                "min-w-0 wrap-break-word text-lg font-semibold text-foreground"
              ),
              h.DataAttribute("morph", "title"),
            ],
            [session.title]
          ),
          closeButton({ onCover: false, sessionId: session.id }, context, h),
        ]
      ),
      h.div(
        [
          h.Class(
            "flex-auto min-h-0 overflow-y-auto [-webkit-overflow-scrolling:touch]"
          ),
          h.DataAttribute("session-body", String(session.id)),
        ],
        [sessionBody(model, session, context, h)]
      ),
    ]
  );
};

export const sessionModal = (
  options: Readonly<{
    context: PageContext;
    model: EventPageModel;
    session: Option.Option<SessionView>;
  }>,
  h: H
): Html => {
  const { context, model } = options;

  return h.dialog(
    [
      h.Id("session-dialog"),
      h.Class("modal modal-capped max-w-200 w-[calc(100%-0.5rem)]"),
      ...Option.match(options.session, {
        onNone: () => [],
        onSome: (session: SessionView) => [
          h.AriaLabelledBy(`session-${session.id}-title`),
        ],
      }),
      h.OnCancelPreventDefault(EventPageMessage.ClosedSessionDialog()),
    ],
    Option.match(options.session, {
      onNone: () => [],
      onSome: (session: SessionView) => [
        sessionContent(model, session, context, h),
        footer(model, session, context, h),
      ],
    })
  );
};
