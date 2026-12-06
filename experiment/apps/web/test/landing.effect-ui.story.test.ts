import { describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Story } from "effect/ui/testing";

import {
  CheckAct,
  CheckAudience,
  Landing,
  LandingMessage,
  LatchChoreography,
  ReadCheckedAct,
  ReadLocationHash,
  ReplaceAudienceHash,
} from "../src/client/effect-ui/pages/landing/behaviour.js";

const started = Effect.gen(function* startLanding() {
  const steps = yield* Story.make(Landing, {});

  return steps
    .resolve(ReadCheckedAct, LandingMessage.ReadCheckedAct({ act: 1 }))
    .resolve(
      ReadLocationHash,
      LandingMessage.ChangedLocationHash({ hash: "kontakt" })
    )
    .resolve(LatchChoreography, LandingMessage.Done());
});

describe("landing behaviour on effect/ui", () => {
  it.effect("a tick advances the stage and wraps after the sixth act", () =>
    Effect.gen(function* autoplay() {
      const steps = yield* started;

      steps
        .send(LandingMessage.AdvancedAct())
        .expectExact(CheckAct)
        .resolve(CheckAct, LandingMessage.Done())
        .send(LandingMessage.ReadCheckedAct({ act: 6 }))
        .send(LandingMessage.AdvancedAct())
        .expectExact(CheckAct)
        .resolve(CheckAct, LandingMessage.Done());
    })
  );

  it.effect("pressing an act key selects it and stops autoplay for good", () =>
    Effect.gen(function* keyStopsAutoplay() {
      const steps = yield* started;

      steps
        .send(LandingMessage.PressedActKey({ act: 4 }))
        .expectExact(CheckAct)
        .resolve(CheckAct, LandingMessage.Done())
        .send(LandingMessage.AdvancedAct())
        .expectNone();
    })
  );

  it.effect(
    "choosing an act by hand stops autoplay without touching the DOM",
    () =>
      Effect.gen(function* manualAct() {
        const steps = yield* started;

        steps
          .send(LandingMessage.ChangedAct({ act: 3 }))
          .expectNone()
          .send(LandingMessage.AdvancedAct())
          .expectNone();
      })
  );

  it.effect(
    "a deep link to the players hash selects the players audience",
    () =>
      Effect.gen(function* deepLink() {
        const steps = yield* started;

        steps
          .send(LandingMessage.ChangedLocationHash({ hash: "gracze" }))
          .expectExact(CheckAudience)
          .resolve(CheckAudience, LandingMessage.Done());
      })
  );

  it.effect("an unrelated hash leaves the audience alone", () =>
    Effect.gen(function* unrelatedHash() {
      const steps = yield* started;

      steps
        .send(LandingMessage.ChangedLocationHash({ hash: "scena" }))
        .expectNone();
    })
  );

  it.effect("choosing an audience writes it to the address bar", () =>
    Effect.gen(function* audienceToHash() {
      const steps = yield* started;

      steps
        .send(LandingMessage.ChangedAudience({ audience: "players" }))
        .expectExact(ReplaceAudienceHash)
        .resolve(ReplaceAudienceHash, LandingMessage.Done());
    })
  );
});
