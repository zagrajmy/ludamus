import { expect, layer } from "@effect/vitest";
import { CurrentSphere, CurrentViewer } from "@zagrajmy/core";
import { claimOffer } from "@zagrajmy/core/enrollment/claim-offer-capability";
import { expireOffers } from "@zagrajmy/core/enrollment/expire-offers-capability";
import { readEnrollFooter } from "@zagrajmy/core/enrollment/read-enroll-footer-capability";
import { readEnrollmentForm } from "@zagrajmy/core/enrollment/read-enrollment-form-capability";
import { submitEnrollments } from "@zagrajmy/core/enrollment/submit-enrollments-capability";
import { DateTime, Duration, Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import { TestClock } from "effect/testing";

import { MailOutbox } from "../src/enrollment-notifier.js";
import type { OutgoingMail } from "../src/enrollment-notifier.js";
import { toSqlDateTime } from "../src/rows.js";
import { sessionIdOf, sphereIdOf, userIdOf } from "./seed-keys.js";
import { countRows, seedNow } from "./seed.js";
import { DatabaseTest } from "./support/database-test.js";

const seatAvailable = sessionIdOf({
  event: "enroll-states",
  title: "Seat Available Demo",
});

const waitingListOnly = sessionIdOf({
  event: "enroll-states",
  title: "Waiting List Only Demo",
});

const waitlistPromotion = sessionIdOf({
  event: "waitlist-demo",
  title: "Waitlist Promotion Demo",
});

const lateResignation1 = sessionIdOf({
  event: "closed-enrollment",
  title: "Late Resignation Demo 1",
});

const lateResignation2 = sessionIdOf({
  event: "closed-enrollment",
  title: "Late Resignation Demo 2",
});

const asViewer =
  (username: string, sphereDomain = "localhost:8000") =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* provideViewer() {
      const id = yield* userIdOf(username);
      const sphere = yield* sphereIdOf(sphereDomain);

      return yield* effect.pipe(
        Effect.provideService(
          CurrentViewer,
          Option.some({ id, isSuperuser: false })
        ),
        Effect.provideService(CurrentSphere, {
          domain: sphereDomain,
          id: sphere,
          name: "Root",
        })
      );
    });

const atSeedTime = Effect.gen(function* atSeedTime() {
  yield* TestClock.setTime(DateTime.toEpochMillis(yield* seedNow));
});

const StatusRow = Schema.Struct({ status: Schema.String, userId: Schema.Int });

const statuses = (sessionId: number) =>
  Effect.gen(function* readStatuses() {
    const sql = yield* SqlClient;

    return yield* sql`SELECT user_id AS userId, status FROM session_participant
      WHERE session_id = ${sessionId} ORDER BY user_id`.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(StatusRow)))
    );
  });

const NotificationRow = Schema.Struct({
  kind: Schema.String,
  title: Schema.String,
  url: Schema.String,
});

const notificationsOf = (userId: number) =>
  Effect.gen(function* readNotifications() {
    const sql = yield* SqlClient;

    return yield* sql`SELECT kind, title, url FROM notification WHERE recipient_id = ${userId}
      ORDER BY id DESC LIMIT 5`.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(NotificationRow)))
    );
  });

const explicit = (options: {
  sessionId: number;
  userId: number;
  value: string;
}) =>
  submitEnrollments.handler({
    choices: [{ userId: options.userId, value: options.value }],
    guests: null,
    mode: "explicit",
    party: null,
    sessionId: options.sessionId,
  });

layer(DatabaseTest, { buildPerTest: true })("enrollment capabilities", (it) => {
  it.effect(
    "a session with room offers the viewer a seat: Seat Available Demo has 5 seats left",
    () =>
      Effect.gen(function* roomLeft() {
        yield* atSeedTime;
        const session = yield* seatAvailable;

        const form = yield* readEnrollmentForm.handler({
          party: null,
          sessionId: session,
        });

        const [footer] = yield* readEnrollFooter.handler({
          sessionIds: [session],
        });

        expect(form.seats.seatsLeft).toBe(5);
        expect(form.rows[0]).toMatchObject({
          boxChecked: true,
          checked: false,
          disabled: false,
          isViewer: true,
        });
        expect(form.ctaLabel).toBe("Join this session");
        expect(footer?.footer.actions).toMatchObject({
          badge: null,
          submitLabel: "Enroll",
          submitValue: "enroll",
        });
      }).pipe(asViewer("e2e-tester"))
  );

  it.effect(
    "taking the seat writes one confirmed row and flips the footer to Cancel",
    () =>
      Effect.gen(function* takeSeat() {
        yield* atSeedTime;

        const session = yield* seatAvailable;
        const tester = yield* userIdOf("e2e-tester");

        const done = yield* explicit({
          sessionId: session,
          userId: tester,
          value: "enroll",
        });

        expect(yield* statuses(session)).toEqual([
          { status: "confirmed", userId: tester },
        ]);
        expect(done.footer.actions).toMatchObject({
          badge: { label: "You're enrolled" },
          submitLabel: "Cancel",
          submitValue: "cancel",
        });
        expect(done.notices).toEqual([
          {
            args: [],
            items: [{ msgid: "%(name)s", name: "E2E Tester" }],
            level: "success",
            msgid: "Enrolled: {}",
            vars: {},
          },
        ]);
      }).pipe(asViewer("e2e-tester"))
  );

  it.effect(
    "a full session offers the waiting list and refuses a seat without writing",
    () =>
      Effect.gen(function* fullSession() {
        yield* atSeedTime;

        const session = yield* waitingListOnly;
        const tester = yield* userIdOf("e2e-tester");

        const [footer] = yield* readEnrollFooter.handler({
          sessionIds: [session],
        });

        expect(footer?.footer.actions?.submitValue).toBe("waitlist");

        const before = yield* statuses(session);

        const refused = yield* explicit({
          sessionId: session,
          userId: tester,
          value: "enroll",
        }).pipe(Effect.flip);

        expect(refused._tag).toBe("EnrollmentRefused");
        expect(yield* statuses(session)).toEqual(before);

        const joined = yield* explicit({
          sessionId: session,
          userId: tester,
          value: "waitlist",
        });

        expect(joined.footer.actions?.badge?.label).toBe("On the waiting list");
        expect(yield* statuses(session)).toContainEqual({
          status: "waiting",
          userId: tester,
        });
      }).pipe(asViewer("e2e-tester"))
  );

  it.effect(
    "a session id from another sphere is NotFound and writes nothing",
    () =>
      Effect.gen(function* foreignSession() {
        yield* atSeedTime;
        const before = yield* countRows("session_participant");
        const session = yield* seatAvailable;

        const read = yield* readEnrollmentForm
          .handler({ party: null, sessionId: session })
          .pipe(Effect.flip);

        const written = yield* explicit({
          sessionId: session,
          userId: yield* userIdOf("e2e-tester"),
          value: "enroll",
        }).pipe(Effect.flip);

        expect(read._tag).toBe("NotFound");
        expect(written._tag).toBe("NotFound");
        expect(yield* countRows("session_participant")).toBe(before);
      }).pipe(asViewer("e2e-tester", "crew.localhost:8000"))
  );

  it.effect(
    "a cancel frees the seat and promotes the first waiter in AUTO mode, who is notified and mailed",
    () => {
      const mails: OutgoingMail[] = [];

      return Effect.gen(function* cancelPromotes() {
        yield* atSeedTime;
        const session = yield* waitlistPromotion;
        const waiter = yield* userIdOf("e2e-waiter");

        const done = yield* submitEnrollments.handler({
          choices: [],
          guests: null,
          mode: "desired",
          party: null,
          sessionId: session,
        });

        expect(done.notices.map((notice) => notice.msgid)).toEqual([
          "Cancelled: {}",
        ]);
        expect(yield* statuses(session)).toEqual([
          { status: "confirmed", userId: waiter },
        ]);

        const [promoted] = yield* notificationsOf(waiter);
        expect(promoted?.kind).toBe("waitlist_promoted");
        expect(promoted?.title).toBe(
          "You're in: a spot opened in Waitlist Promotion Demo"
        );
        expect(promoted?.url).toBe(
          `http://localhost:8000/event/waitlist-demo/session/${session}/enrollment/`
        );
        expect(mails.map((mail) => mail.to)).toEqual(["e2e-waiter@test.local"]);
      }).pipe(
        asViewer("admin"),
        Effect.provideService(MailOutbox, {
          send: (mail) =>
            Effect.sync(() => {
              mails.push(mail);
            }),
        })
      );
    }
  );

  it.effect(
    "the sweep releases a lapsed offer once and is a no-op the second time",
    () =>
      Effect.gen(function* sweep() {
        yield* atSeedTime;
        const sql = yield* SqlClient;
        const now = yield* DateTime.now;
        const lapsed = toSqlDateTime(DateTime.subtract(now, { minutes: 5 }));
        const session = yield* seatAvailable;
        const tester = yield* userIdOf("e2e-tester");

        yield* sql`INSERT INTO session_participant ${sql.insert({
          claim_token: "lapsed-token",
          claimed_at: null,
          creation_time: lapsed,
          enrolled_by_id: null,
          modification_time: lapsed,
          offer_expires_at: lapsed,
          offered_at: lapsed,
          party_id: null,
          session_id: session,
          status: "offered",
          user_id: tester,
        })}`;

        const first = yield* expireOffers.handler({});
        const second = yield* expireOffers.handler({});

        expect(first.expired).toBe(1);
        expect(second).toEqual({ expired: 0, promoted: 0 });
        expect(yield* statuses(session)).toEqual([]);
        expect((yield* notificationsOf(tester))[0]?.kind).toBe("offer_expired");
      }).pipe(asViewer("e2e-tester"))
  );

  it.effect(
    "a claim over an overlapping seat fails with conflict and drops the offer (plan 021)",
    () =>
      Effect.gen(function* claimConflict() {
        yield* atSeedTime;
        const sql = yield* SqlClient;
        const now = yield* DateTime.now;
        const stamp = toSqlDateTime(now);
        const waiter = yield* userIdOf("e2e-waiter");
        const confirmedIn = yield* lateResignation1;
        const offeredIn = yield* lateResignation2;

        yield* sql`INSERT INTO session_participant ${sql.insert({
          claim_token: "",
          claimed_at: null,
          creation_time: stamp,
          enrolled_by_id: null,
          modification_time: stamp,
          offer_expires_at: null,
          offered_at: null,
          party_id: null,
          session_id: confirmedIn,
          status: "confirmed",
          user_id: waiter,
        })}`;

        yield* sql`INSERT INTO session_participant ${sql.insert({
          claim_token: "held-token",
          claimed_at: null,
          creation_time: stamp,
          enrolled_by_id: null,
          modification_time: stamp,
          offer_expires_at: toSqlDateTime(
            DateTime.addDuration(now, Duration.hours(2))
          ),
          offered_at: stamp,
          party_id: null,
          session_id: offeredIn,
          status: "offered",
          user_id: waiter,
        })}`;

        const claimed = yield* claimOffer.handler({ token: "held-token" });

        expect(claimed.outcome).toBe("conflict");
        expect(yield* statuses(offeredIn)).not.toContainEqual(
          expect.objectContaining({ userId: waiter })
        );
      }).pipe(asViewer("e2e-tester"))
  );
});
