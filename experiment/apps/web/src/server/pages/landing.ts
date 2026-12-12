import { FeedStore } from "@zagrajmy/core/ports/feed-store";
import { LandingStore } from "@zagrajmy/core/ports/landing-store";
import { Effect, Option } from "effect";

import { encounterCardOf } from "../../app/feed.js";
import type { LandingFlags } from "../../client/landing/flags.js";
import { storedTimestamp } from "../format/instant.js";
import { mediaUrl } from "../request-context.js";
import type { RequestContext } from "../request-context.js";

const landingEncounters = 4;

export const contactEmail = "kontakt@zagrajmy.net";

export const showcaseUrl = "https://kapitularz.zagrajmy.net/";

const conventionSubdomains: readonly string[] = [
  "kapitularz",
  "bachanalia",
  "o2f",
];

export const conventionDomains = (context: RequestContext) =>
  conventionSubdomains.map(
    (subdomain) => `${subdomain}.${context.rootSphere.domain}`
  );

export const loadConventions = Effect.fn("Landing.conventions")(
  function* loadConventions(context: RequestContext) {
    const store = yield* LandingStore;
    const domains = conventionDomains(context);

    const rows = yield* store.conventions({
      domains,
      now: storedTimestamp(context.now),
    });

    return rows.toSorted(
      (left, right) =>
        domains.indexOf(left.domain) - domains.indexOf(right.domain)
    );
  }
);

export const loadLanding = Effect.fn("LandingPage.load")(function* loadLanding(
  context: RequestContext
) {
  const conventions = yield* loadConventions(context);
  const store = yield* LandingStore;
  const stats = yield* store.stats;
  const feed = yield* FeedStore;

  const viewerId = Option.match(context.viewer, {
    onNone: () => null,
    onSome: (viewer) => viewer.id,
  });

  const encounters =
    context.sphere.encountersPolicy === "none"
      ? []
      : (yield* feed.listUpcomingEncounters({
          now: storedTimestamp(context.now),
          sphereId: context.sphere.id,
          viewerId,
        })).slice(0, landingEncounters);

  const flags: LandingFlags = {
    contactEmail,
    conventions: conventions.map((convention) => ({
      coverUrl:
        convention.coverImage === ""
          ? "/static/placeholder-images/03.webp"
          : mediaUrl(convention.coverImage),
      domain: convention.domain,
      eventSlug: convention.eventSlug,
      name: convention.name,
    })),
    encounters: encounters.map((encounter) =>
      encounterCardOf({ context, encounter, viewerId })
    ),
    encountersEnabled: context.sphere.encountersPolicy !== "none",
    showcaseUrl,
    stats: { events: stats.events, sessions: stats.sessions },
  };

  return flags;
});
