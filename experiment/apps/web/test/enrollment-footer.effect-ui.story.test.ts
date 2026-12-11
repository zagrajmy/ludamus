import { describe, expect, it } from "@effect/vitest";
import { Effect, Option, Predicate } from "effect";
import { Story } from "effect/ui/testing";

import {
  PatchSeat,
  SubmitFooterChoice,
} from "../src/client/effect-ui/pages/event-page/island-commands.js";
import {
  Enrollment,
  ScheduleIslandMessage,
} from "../src/client/effect-ui/pages/event-page/island-model.js";
import { scheduleIslandProps } from "../src/client/effect-ui/pages/event-page/page.js";
import { ScheduleIsland } from "../src/client/effect-ui/pages/event-page/schedule-island.js";
import { enrolledFooter, enrollFooter, seats } from "./enrollment.fixtures.js";
import { eventPageFlags } from "./event-page.fixtures.js";

const props = scheduleIslandProps(eventPageFlags({ signedIn: true }));

const seated = {
  busy: false,
  error: "",
  eventSlug: "spring-meet",
  footer: enrollFooter,
  notice: "",
  sessionId: 1,
  unconfirmed: Option.none(),
  viewer: { avatarUrl: Option.none<string>(), name: "Wren" },
  viewerId: 7,
};

const answer = (sessionId: number) =>
  ScheduleIslandMessage.GotEnrollFooter({
    eventSlug: "spring-meet",
    footer: enrolledFooter,
    seats: seats({ seatsLeft: 5 }),
    sessionId,
    viewer: { avatarUrl: Option.none<string>(), name: "Wren" },
    viewerId: 7,
  });

const isBusy = (enrollment: typeof Enrollment.Type) =>
  Predicate.isTagged(enrollment, "Seat") && enrollment.state.busy;

describe("the session dialog's seat control on effect/ui", () => {
  it.effect(
    "an answer for the session the dialog waits on becomes its seat control",
    () =>
      Effect.gen(function* answered() {
        const steps = yield* Story.make(ScheduleIsland, props);

        steps
          .given((model) => ({
            ...model,
            enrollment: Enrollment.Loading({ sessionId: 1 }),
          }))
          .send(answer(1))
          .check((current) => {
            expect(current.model.enrollment._tag).toBe("Seat");
          });
      })
  );

  it.effect(
    "an answer for a dialog the reader already closed and reopened elsewhere is ignored",
    () =>
      Effect.gen(function* stale() {
        const steps = yield* Story.make(ScheduleIsland, props);

        steps
          .given((model) => ({
            ...model,
            enrollment: Enrollment.Seat({ state: seated }),
          }))
          .send(answer(2))
          .check((current) => {
            expect(current.model.enrollment).toEqual(
              Enrollment.Seat({ state: seated })
            );
          });
      })
  );

  it.effect(
    "enrolling posts the viewer's own explicit choice and marks the control busy until it lands",
    () =>
      Effect.gen(function* enrolling() {
        const steps = yield* Story.make(ScheduleIsland, props);

        steps
          .given((model) => ({
            ...model,
            enrollment: Enrollment.Seat({ state: seated }),
          }))
          .send(ScheduleIslandMessage.ClickedFooterChoice({ sessionId: 1 }))
          .check((current) => {
            expect(isBusy(current.model.enrollment)).toBe(true);
          })
          .expectExact(
            SubmitFooterChoice.make({
              confirm: "",
              locale: "en",
              sessionId: 1,
              value: "enroll",
              viewerId: 7,
            })
          )
          .resolve(
            SubmitFooterChoice,
            ScheduleIslandMessage.SucceededSubmitEnrollments({
              footer: enrolledFooter,
              notice: "Enrolled: Ola",
              seats: seats({ enrolledCount: 1, seatsLeft: 5 }),
              sessionId: 1,
            })
          )
          .check((current) => {
            expect(isBusy(current.model.enrollment)).toBe(false);
          })
          .resolve(
            PatchSeat,
            ScheduleIslandMessage.Projected({
              visibleCount: props.visibleCount,
            })
          );
      })
  );

  it.effect("a refused enroll keeps the control and carries the reason", () =>
    Effect.gen(function* refused() {
      const steps = yield* Story.make(ScheduleIsland, props);

      steps
        .given((model) => ({
          ...model,
          enrollment: Enrollment.Seat({ state: { ...seated, busy: true } }),
        }))
        .send(
          ScheduleIslandMessage.FailedSubmitEnrollments({
            error: "Not enough spots available.",
            footer: null,
            sessionId: 1,
          })
        )
        .check((current) => {
          expect(
            Predicate.isTagged(current.model.enrollment, "Seat") &&
              current.model.enrollment.state.error
          ).toBe("Not enough spots available.");
          expect(isBusy(current.model.enrollment)).toBe(false);
        });
    })
  );
});
