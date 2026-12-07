import {
  EnrollmentRefused,
  submitEnrollmentsContract,
  toggleBookmarkContract,
} from "@zagrajmy/core/contracts";
import { publicDisplayName } from "@zagrajmy/core/user";
import { formatDate } from "@zagrajmy/i18n";
import { Clock, DateTime, Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import { Command, Component } from "effect/ui";

import { Locale, translator } from "../../../../ui/i18n.js";
import { ApiRefused, postApi } from "../../../api-post.js";
import { noticesText } from "../../../enroll-page/notices.js";
import { confirmChoice } from "../../../event-page/enrollment/confirm-choice.js";
import { FilterState } from "../../../event-page/filters.js";
import { ScheduleView, SessionView } from "../../../event-page/flags.js";
import type { RosterEntry } from "../../../event-page/flags.js";
import { patchBookmark, patchSeat } from "./dom-patch.js";
import { projectSchedule, swapSchedule } from "./dom-schedule.js";
import { ScheduleIslandMessage } from "./island-model.js";

export const QueryUpdate = Schema.Tuple([
  Schema.String,
  Schema.NullOr(Schema.String),
]);

const Projection = {
  filters: FilterState,
  folded: Schema.Array(Schema.String),
  now: Schema.Finite,
  roomsDay: Schema.String,
};

const withUpdates = (
  options: Readonly<{
    hash: string;
    updates: readonly (typeof QueryUpdate.Type)[];
  }>
) => {
  const params = new URLSearchParams(window.location.search);

  for (const [name, value] of options.updates) {
    if (value === null || value === "") {
      params.delete(name);
    } else {
      params.set(name, value);
    }
  }

  const search = params.toString();

  return `${window.location.pathname}${search === "" ? "" : `?${search}`}${options.hash}`;
};

const currentLocation = () =>
  `${window.location.pathname}${window.location.search}${window.location.hash}`;

export const ReplaceQuery = Command.make(
  "ReplaceQuery",
  { args: { updates: Schema.Array(QueryUpdate) } },
  ({ updates }) =>
    Effect.sync(() => {
      const target = withUpdates({ hash: window.location.hash, updates });

      if (target !== currentLocation()) {
        window.history.replaceState(window.history.state, "", target);
      }

      return Component.noop;
    })
);

export const PushQuery = Command.make(
  "PushQuery",
  { args: { updates: Schema.Array(QueryUpdate) } },
  ({ updates }) =>
    Effect.sync(() => {
      const target = withUpdates({ hash: "", updates });

      if (target !== currentLocation()) {
        window.history.pushState(null, "", target);
      }

      return Component.noop;
    })
);

export const LoadHref = Command.make(
  "LoadHref",
  { args: { href: Schema.String } },
  ({ href }) =>
    Effect.sync(() => {
      window.location.assign(href);

      return Component.noop;
    })
);

export const Project = Command.make(
  "Project",
  { args: Projection },
  (projection) =>
    Effect.sync(() =>
      ScheduleIslandMessage.Projected({
        visibleCount: projectSchedule(projection),
      })
    )
);

export const SwapSchedule = Command.make(
  "SwapSchedule",
  { args: { view: ScheduleView } },
  ({ view }) =>
    Effect.suspend(() =>
      swapSchedule(`${window.location.pathname}${window.location.search}`)
    ).pipe(
      Effect.map((ok) => ScheduleIslandMessage.SwappedSchedule({ ok, view }))
    )
);

const afterPaint = Effect.callback<number>((resume) => {
  requestAnimationFrame((time) => {
    resume(Effect.succeed(time));
  });
});

const DIALOG_WAIT_FRAMES = 600;

const hasDialogBody = (sessionId: number) =>
  document.querySelector(
    `[data-session-dialog] [data-session-body="${String(sessionId)}"]`
  ) !== null;

const dialogBodyRendered = (sessionId: number) =>
  Effect.sync(() => hasDialogBody(sessionId)).pipe(
    Effect.flatMap((isReady) =>
      isReady
        ? Effect.succeed(true)
        : afterPaint.pipe(Effect.map(() => hasDialogBody(sessionId)))
    ),
    Effect.repeat({
      times: DIALOG_WAIT_FRAMES,
      until: (isReady) => isReady,
    })
  );

export const ShowDialog = Command.make(
  "ShowDialog",
  { args: { animate: Schema.Boolean, sessionId: Schema.Int } },
  (options) =>
    dialogBodyRendered(options.sessionId).pipe(
      Effect.andThen(
        Effect.promise(() => import("./dom-dialog.js")).pipe(
          Effect.flatMap(({ showSessionDialog }) => showSessionDialog(options))
        )
      ),
      Effect.as(Component.noop)
    )
);

export const CloseDialog = Command.make(
  "CloseDialog",
  { args: { sessionId: Schema.Int } },
  ({ sessionId }) =>
    Effect.promise(() => import("./dom-dialog.js")).pipe(
      Effect.flatMap(({ closeSessionDialog }) => closeSessionDialog(sessionId)),
      Effect.as(Component.noop)
    )
);

const decodeSession = Schema.decodeUnknownEffect(
  Schema.toCodecJson(SessionView)
);

export const ReadSession = Command.make(
  "ReadSession",
  { args: { sessionId: Schema.Int, slug: Schema.String } },
  ({ sessionId, slug }) =>
    HttpClient.post(`/event/${slug}/session/${sessionId}/view/`, {
      headers: { accept: "application/json" },
    }).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.json),
      Effect.provide(FetchHttpClient.layer),
      Effect.provideService(FetchHttpClient.RequestInit, {
        credentials: "same-origin",
      }),
      Effect.flatMap(decodeSession),
      Effect.map((session) => ScheduleIslandMessage.GotSession({ session })),
      Effect.orElseSucceed(() =>
        ScheduleIslandMessage.FailedReadSession({ sessionId })
      )
    )
);

export const ScrollTo = Command.make(
  "ScrollTo",
  { args: { selector: Schema.String } },
  ({ selector }) =>
    afterPaint.pipe(
      Effect.map(() => {
        document.querySelector(selector)?.scrollIntoView({ block: "start" });

        return Component.noop;
      })
    )
);

export const Focus = Command.make(
  "Focus",
  { args: { selector: Schema.String } },
  ({ selector }) =>
    afterPaint.pipe(
      Effect.map(() => {
        document
          .querySelector<HTMLElement>(selector)
          ?.focus({ preventScroll: true });

        return Component.noop;
      })
    )
);

export const BlurActive = Command.make("BlurActive", {}, () =>
  Effect.sync(() => {
    const active = document.activeElement;

    if (active instanceof HTMLElement) {
      active.blur();
    }

    return Component.noop;
  })
);

const focusStayedNear = (input: HTMLInputElement) => {
  const active = document.activeElement;

  return (
    active === null ||
    active === document.body ||
    (input.closest("[data-combobox]")?.contains(active) ?? active === input)
  );
};

export const SettleComboboxFocus = Command.make(
  "SettleComboboxFocus",
  { args: { selector: Schema.String } },
  ({ selector }) =>
    Effect.sync(() => {
      const input = document.querySelector(selector);

      if (input instanceof HTMLInputElement && focusStayedNear(input)) {
        if (window.matchMedia("(pointer: coarse)").matches) {
          input.blur();
        } else {
          input.focus({ preventScroll: true });
          input.select();
        }
      }

      return Component.noop;
    })
);

export const SelectInputText = Command.make(
  "SelectInputText",
  { args: { selector: Schema.String } },
  ({ selector }) =>
    Effect.sync(() => {
      const input = document.querySelector(selector);

      if (input instanceof HTMLInputElement) {
        input.select();
      }

      return Component.noop;
    })
);

export const ReadClock = Command.make("ReadClock", {}, () =>
  Clock.currentTimeMillis.pipe(
    Effect.map((now) => ScheduleIslandMessage.ReadClock({ now }))
  )
);

export const PatchBookmark = Command.make(
  "PatchBookmark",
  {
    args: {
      ...Projection,
      bookmarked: Schema.Boolean,
      count: Schema.Int,
      sessionId: Schema.Int,
    },
  },
  ({ bookmarked, count, sessionId, ...projection }) =>
    Effect.sync(() => {
      patchBookmark({ bookmarked, count, sessionId });

      return ScheduleIslandMessage.Projected({
        visibleCount: projectSchedule(projection),
      });
    })
);

export const PatchSeat = Command.make(
  "PatchSeat",
  {
    args: {
      ...Projection,
      enrolled: Schema.Boolean,
      enrolledLabel: Schema.String,
      sessionId: Schema.Int,
      spotsLabel: Schema.String,
      waiting: Schema.Boolean,
    },
  },
  ({
    enrolled,
    enrolledLabel,
    sessionId,
    spotsLabel,
    waiting,
    ...projection
  }) =>
    Effect.sync(() => {
      patchSeat({ enrolled, enrolledLabel, sessionId, spotsLabel, waiting });

      return ScheduleIslandMessage.Projected({
        visibleCount: projectSchedule(projection),
      });
    })
);

const loadBackend = Effect.promise(() => import("../../../rpc.js"));

const seatsOf = (
  seats: Readonly<{
    enrolledCount: number;
    isFull: boolean;
    seatsLeft: number;
    waitingCount: number;
  }>
) => ({
  enrolledCount: seats.enrolledCount,
  isFull: seats.isFull,
  seatsLeft: seats.seatsLeft,
  waitingCount: seats.waitingCount,
});

export const ReadEnrollFooter = Command.make(
  "ReadEnrollFooter",
  { args: { sessionId: Schema.Int } },
  ({ sessionId }) =>
    Effect.gen(function* readEnrollFooter() {
      const { Backend } = yield* loadBackend;

      return yield* Effect.gen(function* withBackend() {
        const rpc = yield* Backend;

        const [found] = yield* rpc.readEnrollFooter({
          sessionIds: [sessionId],
        });

        return found === undefined
          ? ScheduleIslandMessage.FailedReadEnrollFooter({ sessionId })
          : ScheduleIslandMessage.GotEnrollFooter({
              eventSlug: found.eventSlug,
              footer: found.footer,
              seats: seatsOf(found.seats),
              sessionId,
              viewer: {
                avatarUrl:
                  found.viewerAvatarUrl === ""
                    ? Option.none()
                    : Option.some(found.viewerAvatarUrl),
                name: found.viewerName,
              },
              viewerId: found.viewerId,
            });
      }).pipe(Effect.provide(Backend.layer));
    }).pipe(
      Effect.orElseSucceed(() =>
        ScheduleIslandMessage.FailedReadEnrollFooter({ sessionId })
      )
    )
);

export const SubmitFooterChoice = Command.make(
  "SubmitFooterChoice",
  {
    args: {
      confirm: Schema.String,
      locale: Locale,
      sessionId: Schema.Int,
      value: Schema.String,
      viewerId: Schema.Int,
    },
  },
  ({ confirm, locale, sessionId, value, viewerId }) =>
    Effect.gen(function* submitFooterChoice() {
      const t = translator(locale);

      const proceed = confirmChoice(confirm === "" ? "" : t.t(confirm));

      if (!proceed) {
        return ScheduleIslandMessage.KeptSeat({ sessionId });
      }

      return yield* postApi(`/session/${sessionId}/enrollment/`, {
        choices: [{ userId: viewerId, value }],
        guests: null,
        mode: "explicit",
        party: null,
      }).pipe(
        Effect.flatMap(
          HttpClientResponse.matchStatus({
            "2xx": (response) =>
              HttpClientResponse.schemaBodyJson(
                submitEnrollmentsContract.output
              )(response).pipe(
                Effect.map((done) =>
                  ScheduleIslandMessage.SucceededSubmitEnrollments({
                    footer: done.footer,
                    notice: noticesText(done.notices, t),
                    seats: seatsOf(done.seats),
                    sessionId,
                  })
                )
              ),
            422: (response) =>
              HttpClientResponse.schemaBodyJson(EnrollmentRefused)(
                response
              ).pipe(
                Effect.map((refused) =>
                  ScheduleIslandMessage.FailedSubmitEnrollments({
                    error: noticesText(refused.notices, t),
                    footer: refused.footer,
                    sessionId,
                  })
                )
              ),
            orElse: (response) =>
              Effect.fail(new ApiRefused({ status: response.status })),
          })
        )
      );
    }).pipe(
      Effect.orElseSucceed(() =>
        ScheduleIslandMessage.FailedSubmitEnrollments({
          error: translator(locale).t("Session not found."),
          footer: null,
          sessionId,
        })
      )
    )
);

const waitingLabel = (locale: Locale, created: DateTime.Utc) =>
  formatDate({
    format: "M j, G:i",
    locale,
    value: DateTime.formatIso(created),
  });

export const ReadRoster = Command.make(
  "ReadRoster",
  { args: { locale: Locale, sessionId: Schema.Int, slug: Schema.String } },
  ({ locale, sessionId, slug }) =>
    Effect.gen(function* readRoster() {
      const { Backend } = yield* loadBackend;

      return yield* Effect.gen(function* withBackend() {
        const rpc = yield* Backend;
        const card = yield* rpc.readEventSession({ sessionId, slug });

        const entries: readonly RosterEntry[] = card.participations.map(
          (seat) => ({
            createdLabel: waitingLabel(locale, seat.creationTime),
            person: {
              avatarUrl:
                seat.user.avatarUrl === ""
                  ? Option.none()
                  : Option.some(seat.user.avatarUrl),
              name: publicDisplayName(seat.user) || seat.user.username,
            },
            status: seat.status,
          })
        );

        return ScheduleIslandMessage.GotRoster({ entries, sessionId });
      }).pipe(Effect.provide(Backend.layer));
    }).pipe(Effect.orElseSucceed(() => Component.noop))
);

export const LOGIN_PATH = "/crowd/auth0/do/login";

const bookmarkPath = (sessionId: number) =>
  `/session/${sessionId}/bookmark/` as const;

export const ToggleBookmark = Command.make(
  "ToggleBookmark",
  {
    args: {
      ...Projection,
      bookmarked: Schema.Boolean,
      count: Schema.Int,
      sessionId: Schema.Int,
    },
  },
  ({ bookmarked, count, sessionId, ...projection }) =>
    Effect.gen(function* toggleBookmark() {
      const settled = yield* postApi(bookmarkPath(sessionId), {}).pipe(
        Effect.flatMap(
          HttpClientResponse.matchStatus({
            "2xx": (response) =>
              HttpClientResponse.schemaBodyJson(toggleBookmarkContract.output)(
                response
              ),
            401: () =>
              Effect.sync(() => {
                window.location.assign(
                  `${LOGIN_PATH}?next=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`
                );

                return { bookmarked, count };
              }),
            orElse: (response) =>
              Effect.fail(new ApiRefused({ status: response.status })),
          })
        )
      );

      patchBookmark({ ...settled, sessionId });

      return ScheduleIslandMessage.SettledBookmark({
        sessionId,
        visibleCount: projectSchedule(projection),
      });
    }).pipe(
      Effect.catchCause(() =>
        Effect.sync(() => {
          patchBookmark({ bookmarked, count, sessionId });

          return ScheduleIslandMessage.SettledBookmark({
            sessionId,
            visibleCount: projectSchedule(projection),
          });
        })
      )
    )
);
