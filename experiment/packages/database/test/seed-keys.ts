import {
  EventId,
  FacilitatorId,
  ProposalCategoryId,
  SessionId,
  SpaceId,
  SphereId,
  TrackId,
  UserId,
} from "@zagrajmy/core";
import { Effect, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

const one =
  <A>(schema: Schema.Codec<A, number>) =>
  <E, R>(query: Effect.Effect<readonly object[], E, R>) =>
    query.pipe(
      Effect.flatMap(
        Schema.decodeUnknownEffect(
          Schema.Tuple([Schema.Struct({ id: schema })])
        )
      ),
      Effect.map(([row]) => row.id)
    );

export const sphereIdOf = (domain: string) =>
  Effect.gen(function* lookupSphere() {
    const sql = yield* SqlClient;

    return yield* sql`SELECT sphere.id AS id FROM sphere
      JOIN django_site ON django_site.id = sphere.site_id
      WHERE django_site.domain = ${domain}`.pipe(one(SphereId));
  });

export const eventIdOf = (slug: string) =>
  Effect.gen(function* lookupEvent() {
    const sql = yield* SqlClient;

    return yield* sql`SELECT id FROM event WHERE slug = ${slug}`.pipe(
      one(EventId)
    );
  });

export const userIdOf = (username: string) =>
  Effect.gen(function* lookupUser() {
    const sql = yield* SqlClient;

    return yield* sql`SELECT id FROM user WHERE username = ${username}`.pipe(
      one(UserId)
    );
  });

export const sessionIdOf = (key: Readonly<{ event: string; title: string }>) =>
  Effect.gen(function* lookupSession() {
    const sql = yield* SqlClient;

    return yield* sql`SELECT session.id AS id FROM session
      JOIN event ON event.id = session.event_id
      WHERE event.slug = ${key.event} AND session.title = ${key.title}`.pipe(
      one(SessionId)
    );
  });

export const trackIdOf = (key: Readonly<{ event: string; slug: string }>) =>
  Effect.gen(function* lookupTrack() {
    const sql = yield* SqlClient;

    return yield* sql`SELECT track.id AS id FROM track
      JOIN event ON event.id = track.event_id
      WHERE event.slug = ${key.event} AND track.slug = ${key.slug}`.pipe(
      one(TrackId)
    );
  });

export const categoryIdOf = (key: Readonly<{ event: string; slug: string }>) =>
  Effect.gen(function* lookupCategory() {
    const sql = yield* SqlClient;

    return yield* sql`SELECT proposal_category.id AS id FROM proposal_category
      JOIN event ON event.id = proposal_category.event_id
      WHERE event.slug = ${key.event} AND proposal_category.slug = ${key.slug}`.pipe(
      one(ProposalCategoryId)
    );
  });

export const facilitatorIdOf = (
  key: Readonly<{ event: string; slug: string }>
) =>
  Effect.gen(function* lookupFacilitator() {
    const sql = yield* SqlClient;

    return yield* sql`SELECT facilitator.id AS id FROM facilitator
      JOIN event ON event.id = facilitator.event_id
      WHERE event.slug = ${key.event} AND facilitator.slug = ${key.slug}`.pipe(
      one(FacilitatorId)
    );
  });

export const spaceIdOf = (key: Readonly<{ event: string; name: string }>) =>
  Effect.gen(function* lookupSpace() {
    const sql = yield* SqlClient;

    return yield* sql`SELECT space.id AS id FROM space
      JOIN event ON event.id = space.event_id
      WHERE event.slug = ${key.event} AND space.name = ${key.name}`.pipe(
      one(SpaceId)
    );
  });
