import { describe, it } from "@effect/vitest";
import type {
  EnrollmentForm,
  EnrollmentRow,
} from "@zagrajmy/core/enrollment/api";
import { Effect } from "effect";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";

import {
  AcceptForm,
  AcceptMessage,
  AcceptProposal,
} from "../src/client/effect-ui/pages/accept-page.js";
import {
  EnrollForm,
  EnrollMessage,
  SubmitEnroll,
} from "../src/client/effect-ui/pages/enroll-page.js";
import {
  OfferActions,
  OfferMessage,
  ResolveOffer,
} from "../src/client/effect-ui/pages/offer-page.js";

const row = (
  overrides: Partial<EnrollmentRow> & Pick<EnrollmentRow, "userId">
): EnrollmentRow => ({
  badge: { label: "Available", variant: "muted" },
  boxChecked: false,
  checked: false,
  disabled: false,
  isViewer: false,
  needsApproval: false,
  occupiesSeat: false,
  person: {
    avatarUrl: "",
    email: "",
    name: `Person ${overrides.userId}`,
    useGravatar: false,
  },
  reason: "",
  ...overrides,
});

const form = (overrides: Partial<EnrollmentForm>): EnrollmentForm => ({
  agenda: null,
  ctaLabel: "Confirm",
  description: "",
  eventCoverImage: "",
  eventName: "Spring Meet",
  eventSlug: "spring-meet",
  facilitatorName: "Alex Morgan",
  guests: null,
  minAge: 0,
  partyChoices: [],
  presenter: null,
  rows: [],
  seats: {
    effectiveParticipantsLimit: 1,
    eligibleWindowIds: [1],
    enrolledCount: 1,
    isFull: true,
    seatsLeft: 0,
    waitingCount: 1,
  },
  selectedPartyId: null,
  sessionCoverImage: "",
  sessionId: 1,
  shadowbanWarnings: [],
  title: "Waitlist Promotion Demo",
  ...overrides,
});

const enrollProps = (enrollment: EnrollmentForm) => ({
  avatars: [],
  eventUrl: "/event/spring-meet/",
  form: enrollment,
  locale: "en" as const,
  partiesUrl: "/crowd/profile/parties/",
  partyParam: null,
});

const seated = row({
  badge: { label: "Already enrolled", variant: "success" },
  boxChecked: true,
  checked: true,
  isViewer: true,
  occupiesSeat: true,
  person: { avatarUrl: "", email: "", name: "Ola", useGravatar: false },
  userId: 7,
});

const include = HtmlLocator.role("checkbox", { name: /Include/u });

describe("the enroll page on effect/ui", () => {
  it.effect(
    "unticking a viewer who holds the seat says they will leave and still reads Confirm",
    () =>
      Effect.gen(function* untick() {
        const scene = yield* HtmlScene.make(
          EnrollForm,
          enrollProps(form({ rows: [seated] }))
        );

        scene
          .expect(include)
          .toBeChecked()
          .click(include)
          .expect(Locator.text("Will leave the session"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Confirm" }))
          .toExist();
      })
  );

  it.effect(
    "confirming posts the desired state, leaving the unticked viewer out",
    () =>
      Effect.gen(function* confirm() {
        const scene = yield* HtmlScene.make(
          EnrollForm,
          enrollProps(form({ rows: [seated] }))
        );

        scene
          .click(include)
          .click(HtmlLocator.role("button", { name: "Confirm" }))
          .expectExact(
            SubmitEnroll.make({
              eventSlug: "spring-meet",
              input: {
                choices: [{ userId: 7, value: "" }],
                guests: null,
                mode: "desired",
                party: null,
                sessionId: 1,
              },
              locale: "en",
            })
          )
          .resolve(SubmitEnroll, EnrollMessage.Left());
      })
  );

  it.effect(
    "a newcomer on a full session is told they join the waiting list",
    () =>
      Effect.gen(function* waiting() {
        const scene = yield* HtmlScene.make(
          EnrollForm,
          enrollProps(
            form({
              rows: [row({ boxChecked: true, isViewer: true, userId: 7 })],
            })
          )
        );

        scene
          .expect(Locator.text("Joins the waiting list"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Join the waiting list" }))
          .toExist();
      })
  );
});

describe("the offer page on effect/ui", () => {
  const props = { locale: "en" as const, token: "abc" };

  it.effect("claiming resolves the offer once", () =>
    Effect.gen(function* claim() {
      const scene = yield* HtmlScene.make(OfferActions, props);

      scene
        .click(HtmlLocator.role("button", { name: "Claim my spot" }))
        .expectExact(
          ResolveOffer.make({ action: "claim", locale: "en", token: "abc" })
        )
        .resolve(ResolveOffer, OfferMessage.Left());
    })
  );

  it.effect("declining asks first and cancelling keeps the seat", () =>
    Effect.gen(function* ask() {
      const scene = yield* HtmlScene.make(OfferActions, props);

      scene
        .expect(HtmlLocator.role("alertdialog"))
        .toBeAbsent()
        .click(HtmlLocator.role("button", { name: "Decline offer" }))
        .expect(HtmlLocator.role("alertdialog"))
        .toExist()
        .click(HtmlLocator.role("button", { name: "Cancel" }))
        .expect(HtmlLocator.role("alertdialog"))
        .toBeAbsent();
    })
  );

  it.effect("confirming the decline releases the seat", () =>
    Effect.gen(function* release() {
      const steps = yield* Story.make(OfferActions, props);

      steps
        .send(OfferMessage.AskedDecline())
        .send(OfferMessage.Confirmed())
        .expectExact(
          ResolveOffer.make({ action: "decline", locale: "en", token: "abc" })
        )
        .resolve(ResolveOffer, OfferMessage.Left());
    })
  );
});

describe("the accept page on effect/ui", () => {
  const props = {
    blocker: "none" as const,
    busy: {},
    durationMinutes: 60,
    eventSlug: "spring-meet",
    locale: "en" as const,
    offeredHint: "",
    sessionId: 4,
    spaceRequired: true,
    spaces: [
      { group: "", id: 1, label: "Hall A" },
      { group: "", id: 2, label: "Hall B" },
    ],
    startTime: "2031-11-09T13:00",
    title: "Dungeon",
  };

  it.effect("refuses to submit until a space is chosen", () =>
    Effect.gen(function* missing() {
      const scene = yield* HtmlScene.make(AcceptForm, props);

      scene
        .click(HtmlLocator.role("button", { name: "Accept and add to agenda" }))
        .expectNone()
        .expect(Locator.text("This field is required."))
        .toExist();
    })
  );

  it.effect("accepting sends the chosen space and start", () =>
    Effect.gen(function* accept() {
      const scene = yield* HtmlScene.make(AcceptForm, props);

      scene
        .change(HtmlLocator.label("Space*(required)"), "2")
        .click(HtmlLocator.role("button", { name: "Accept and add to agenda" }))
        .expectExact(
          AcceptProposal.make({
            eventSlug: "spring-meet",
            locale: "en",
            sessionId: 4,
            spaceId: 2,
            startTime: "2031-11-09T13:00",
            title: "Dungeon",
          })
        )
        .resolve(AcceptProposal, AcceptMessage.Failed({ errors: [] }));
    })
  );

  it.effect("a lone required space is not asked about", () =>
    Effect.gen(function* sole() {
      const scene = yield* HtmlScene.make(AcceptForm, {
        ...props,
        spaces: [{ group: "", id: 1, label: "Hall A" }],
      });

      scene
        .expect(HtmlLocator.label("Space*(required)"))
        .toBeAbsent()
        .click(HtmlLocator.role("button", { name: "Accept and add to agenda" }))
        .expectExact(
          AcceptProposal.make({
            eventSlug: "spring-meet",
            locale: "en",
            sessionId: 4,
            spaceId: 1,
            startTime: "2031-11-09T13:00",
            title: "Dungeon",
          })
        )
        .resolve(AcceptProposal, AcceptMessage.Failed({ errors: [] }));
    })
  );
});
