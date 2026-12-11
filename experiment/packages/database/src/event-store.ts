import {
  DuplicateName,
  Event,
  EventListItem,
  EventProposalSettings,
  EventSettingsChanges,
  ProposalSettingsChanges,
  EventStore,
  EventSummary,
} from "@zagrajmy/core";
import type { SessionSpaceToggle, StoreError } from "@zagrajmy/core";
import { DateTime, Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import { UniqueViolation } from "effect/sql/SqlError";
import type { SqlError } from "effect/sql/SqlError";

import {
  decodeInput,
  decodeOne,
  decodeRows,
  SqlBool,
  SqlDateTime,
  storeFailure,
  toSqlDateTime,
} from "./rows.js";
import { PUBLIC_SCHEDULED_SESSION, ROW_BUDGET } from "./sql-fragments.js";

const EventTimeColumns = {
  endTime: SqlDateTime,
  proposalEndTime: Schema.NullOr(SqlDateTime),
  proposalStartTime: Schema.NullOr(SqlDateTime),
  publicationTime: Schema.NullOr(SqlDateTime),
  startTime: SqlDateTime,
};

const EventRow = Schema.Struct({
  ...Event.fields,
  ...EventTimeColumns,
  allowFacilitatorSessionEdit: Schema.NullOr(SqlBool),
  autoConfirmSessions: SqlBool,
  useParticipantsLabel: SqlBool,
  useSessionCoverPlaceholders: SqlBool,
});

const EventListItemRow = Schema.Struct({
  ...EventListItem.fields,
  ...EventTimeColumns,
});

const ProposalSettingsRow = Schema.Struct({
  ...EventProposalSettings.fields,
  allowAnonymousProposals: SqlBool,
});

const SpaceToggleRow = Schema.Struct({
  eventOverride: Schema.NullOr(SqlBool),
  sphereDefault: SqlBool,
});

const SettingsDefaultsRow = Schema.Struct({
  eventParleyEnabled: Schema.NullOr(SqlBool),
  eventRequireSessionSpace: Schema.NullOr(SqlBool),
  sphereAllowFacilitatorSessionEdit: SqlBool,
  sphereParleyEventsEnabled: SqlBool,
  sphereRequireSessionSpace: SqlBool,
});

const SettingsInput = Schema.Struct({
  changes: EventSettingsChanges,
  id: Event.fields.id,
});

const ProposalSettingsInput = Schema.Struct({
  changes: ProposalSettingsChanges,
  id: Event.fields.id,
});

const sqlTimeOrNull = (value: DateTime.Utc | null) =>
  value === null ? null : toSqlDateTime(value);

const sqlBoolOrNull = (value: boolean | null) =>
  value === null ? null : Number(value);

const isSlugTaken = (error: SqlError) =>
  Schema.is(UniqueViolation)(error.reason) &&
  error.reason.constraint.includes("event.slug");

const settingsFailure =
  (slug: string) =>
  (error: SqlError): Effect.Effect<never, DuplicateName | StoreError> =>
    isSlugTaken(error)
      ? Effect.fail(new DuplicateName({ entity: "Event", takenName: slug }))
      : storeFailure("EventStore.updateSettings")(Effect.fail(error));

const DatesInput = Schema.Struct({
  endTime: Schema.NullOr(Schema.DateTimeUtc),
  id: Event.fields.id,
  startTime: Schema.NullOr(Schema.DateTimeUtc),
});

const FeedInput = Schema.Struct({
  includeHidden: Schema.Boolean,
  now: Schema.DateTimeUtc,
  sphereId: Event.fields.sphereId,
});

const SlugInput = Schema.Struct({
  slug: Schema.String,
  sphereId: Event.fields.sphereId,
});

const InSphereInput = Schema.Struct({
  id: Event.fields.id,
  sphereId: Event.fields.sphereId,
});

const EVENT_COLUMNS = `
  e.id AS id, e.sphere_id AS sphereId, e.name AS name, e.slug AS slug,
  e.description AS description, e.address AS address,
  e.cover_image AS coverImage, e.cover_image_original_name AS coverImageOriginalName,
  e.logo AS logo, e.logo_original_name AS logoOriginalName,
  e.start_time AS startTime, e.end_time AS endTime,
  e.publication_time AS publicationTime,
  e.proposal_start_time AS proposalStartTime, e.proposal_end_time AS proposalEndTime,
  e.visibility AS visibility,
  e.allow_facilitator_session_edit AS allowFacilitatorSessionEdit,
  e.auto_confirm_sessions AS autoConfirmSessions,
  e.use_session_cover_placeholders AS useSessionCoverPlaceholders,
  e.use_participants_label AS useParticipantsLabel,
  COALESCE(ps.description, '') AS proposalDescription`;

export const makeEventStore = Effect.gen(function* makeEventStore() {
  const sql = yield* SqlClient;
  const columns = sql.literal(EVENT_COLUMNS);

  const fromEvent = sql.literal(
    "FROM event e LEFT JOIN event_proposal_settings ps ON ps.event_id = e.id"
  );

  const listPublished = Effect.fn("EventStore.listPublished")(
    function* listPublished(sphereId: EventSummary["sphereId"]) {
      const valid = yield* decodeInput(
        "EventStore.listPublished",
        EventSummary.fields.sphereId
      )(sphereId);

      const now = toSqlDateTime(yield* DateTime.now);

      return yield* sql`
      SELECT id, name, slug, sphere_id AS sphereId,
             start_time AS startTime, end_time AS endTime
      FROM event
      WHERE sphere_id = ${valid}
        AND publication_time IS NOT NULL
        AND publication_time <= ${now}
        AND visibility = 'public'
      ORDER BY start_time ASC
      LIMIT ${ROW_BUDGET.feedEvents}
    `.pipe(decodeRows("EventStore.listPublished", EventSummary));
    }
  );

  const listForFeed = Effect.fn("EventStore.listForFeed")(function* listForFeed(
    options: typeof FeedInput.Type
  ) {
    const input = yield* decodeInput(
      "EventStore.listForFeed",
      FeedInput
    )(options);

    const listed = input.includeHidden
      ? sql`1 = 1`
      : sql`e.publication_time IS NOT NULL AND e.publication_time <= ${toSqlDateTime(input.now)} AND e.visibility = 'public'`;

    return yield* sql`
      SELECT e.id AS id, e.name AS name, e.slug AS slug, e.description AS description,
             e.cover_image AS coverImage, e.start_time AS startTime, e.end_time AS endTime,
             e.publication_time AS publicationTime,
             e.proposal_start_time AS proposalStartTime,
             e.proposal_end_time AS proposalEndTime, e.visibility AS visibility,
             (SELECT COUNT(*) FROM session s
              WHERE s.event_id = e.id AND ${sql.literal(PUBLIC_SCHEDULED_SESSION)}) AS sessionCount
      FROM event e
      WHERE e.sphere_id = ${input.sphereId} AND ${listed}
      ORDER BY e.start_time ASC, e.id ASC
      LIMIT ${ROW_BUDGET.feedEvents}
    `.pipe(decodeRows("EventStore.listForFeed", EventListItemRow));
  });

  const listBySphere = Effect.fn("EventStore.listBySphere")(
    function* listBySphere(sphereId: Event["sphereId"]) {
      const valid = yield* decodeInput(
        "EventStore.listBySphere",
        Event.fields.sphereId
      )(sphereId);

      return yield* sql`
      SELECT ${columns} ${fromEvent}
      WHERE e.sphere_id = ${valid}
      ORDER BY e.start_time DESC, e.id DESC
      LIMIT ${ROW_BUDGET.sphereEvents}
    `.pipe(decodeRows("EventStore.listBySphere", EventRow));
    }
  );

  const read = Effect.fn("EventStore.read")(function* read(id: Event["id"]) {
    const valid = yield* decodeInput("EventStore.read", Event.fields.id)(id);

    return yield* sql`SELECT ${columns} ${fromEvent} WHERE e.id = ${valid}`.pipe(
      decodeOne({
        entity: "Event",
        key: String(valid),
        operation: "EventStore.read",
        row: EventRow,
      })
    );
  });

  const readInSphere = Effect.fn("EventStore.readInSphere")(
    function* readInSphere(options: typeof InSphereInput.Type) {
      const input = yield* decodeInput(
        "EventStore.readInSphere",
        InSphereInput
      )(options);

      return yield* sql`
      SELECT ${columns} ${fromEvent} WHERE e.id = ${input.id} AND e.sphere_id = ${input.sphereId}
    `.pipe(
        decodeOne({
          entity: "Event",
          key: String(input.id),
          operation: "EventStore.readInSphere",
          row: EventRow,
        })
      );
    }
  );

  const readBySlug = Effect.fn("EventStore.readBySlug")(function* readBySlug(
    options: typeof SlugInput.Type
  ) {
    const input = yield* decodeInput(
      "EventStore.readBySlug",
      SlugInput
    )(options);

    return yield* sql`
      SELECT ${columns} ${fromEvent} WHERE e.slug = ${input.slug} AND e.sphere_id = ${input.sphereId}
    `.pipe(
      decodeOne({
        entity: "Event",
        key: input.slug,
        operation: "EventStore.readBySlug",
        row: EventRow,
      })
    );
  });

  const readProposalSettings = Effect.fn("EventStore.readProposalSettings")(
    function* readProposalSettings(eventId: Event["id"]) {
      const valid = yield* decodeInput(
        "EventStore.readProposalSettings",
        Event.fields.id
      )(eventId);

      return yield* sql`
        SELECT COALESCE(MAX(ps.id), 0) AS id,
               COALESCE(MAX(ps.allow_anonymous_proposals), 0) AS allowAnonymousProposals,
               COALESCE(MAX(ps.description), '') AS description
        FROM event_proposal_settings ps WHERE ps.event_id = ${valid}
      `.pipe(
        decodeOne({
          entity: "EventProposalSettings",
          key: String(valid),
          operation: "EventStore.readProposalSettings",
          row: ProposalSettingsRow,
        }),
        Effect.catchTag("NotFound", () =>
          Effect.succeed({
            allowAnonymousProposals: false,
            description: "",
            id: 0,
          })
        )
      );
    }
  );

  const readSessionSpaceToggle = Effect.fn("EventStore.readSessionSpaceToggle")(
    function* readSessionSpaceToggle(id: Event["id"]) {
      const valid = yield* decodeInput(
        "EventStore.readSessionSpaceToggle",
        Event.fields.id
      )(id);

      const toggle = yield* sql`
        SELECT e.require_session_space AS eventOverride,
               sp.require_session_space AS sphereDefault
        FROM event e JOIN sphere sp ON sp.id = e.sphere_id WHERE e.id = ${valid}
      `.pipe(
        decodeOne({
          entity: "Event",
          key: String(valid),
          operation: "EventStore.readSessionSpaceToggle",
          row: SpaceToggleRow,
        })
      );

      const resolved: typeof SessionSpaceToggle.Type = toggle;

      return resolved;
    }
  );

  const updateDates = Effect.fn("EventStore.updateDates")(function* updateDates(
    options: typeof DatesInput.Type
  ) {
    const input = yield* decodeInput(
      "EventStore.updateDates",
      DatesInput
    )(options);

    yield* sql`
        UPDATE event SET
          start_time = COALESCE(${input.startTime === null ? null : toSqlDateTime(input.startTime)}, start_time),
          end_time = COALESCE(${input.endTime === null ? null : toSqlDateTime(input.endTime)}, end_time)
        WHERE id = ${input.id}
      `.pipe(storeFailure("EventStore.updateDates"));
  });

  const readSettingsDefaults = Effect.fn("EventStore.readSettingsDefaults")(
    function* readSettingsDefaults(id: Event["id"]) {
      const valid = yield* decodeInput(
        "EventStore.readSettingsDefaults",
        Event.fields.id
      )(id);

      return yield* sql`
        SELECT e.parley_enabled AS eventParleyEnabled,
               e.require_session_space AS eventRequireSessionSpace,
               sp.allow_facilitator_session_edit AS sphereAllowFacilitatorSessionEdit,
               sp.parley_events_enabled AS sphereParleyEventsEnabled,
               sp.require_session_space AS sphereRequireSessionSpace
        FROM event e JOIN sphere sp ON sp.id = e.sphere_id WHERE e.id = ${valid}
      `.pipe(
        decodeOne({
          entity: "Event",
          key: String(valid),
          operation: "EventStore.readSettingsDefaults",
          row: SettingsDefaultsRow,
        })
      );
    }
  );

  const updateSettings = Effect.fn("EventStore.updateSettings")(
    function* updateSettings(options: typeof SettingsInput.Type) {
      const { changes, id } = yield* decodeInput(
        "EventStore.updateSettings",
        SettingsInput
      )(options);

      const { coverImage: cover, logo } = changes;

      yield* sql`
        UPDATE event SET
          name = ${changes.name},
          slug = ${changes.slug},
          description = ${changes.description},
          address = ${changes.address},
          start_time = ${toSqlDateTime(changes.startTime)},
          end_time = ${toSqlDateTime(changes.endTime)},
          publication_time = ${changes.publicationTime === null ? null : toSqlDateTime(changes.publicationTime)},
          visibility = ${changes.visibility},
          allow_facilitator_session_edit = ${sqlBoolOrNull(changes.allowFacilitatorSessionEdit)},
          require_session_space = ${sqlBoolOrNull(changes.requireSessionSpace)},
          parley_enabled = ${sqlBoolOrNull(changes.parleyEnabled)},
          auto_confirm_sessions = ${Number(changes.autoConfirmSessions)},
          use_session_cover_placeholders = ${Number(changes.useSessionCoverPlaceholders)},
          use_participants_label = ${Number(changes.useParticipantsLabel)},
          cover_image = ${cover === null ? sql.literal("cover_image") : cover.path},
          cover_image_original_name = ${cover === null ? sql.literal("cover_image_original_name") : cover.name},
          logo = ${logo === null ? sql.literal("logo") : logo.path},
          logo_original_name = ${logo === null ? sql.literal("logo_original_name") : logo.name}
        WHERE id = ${id}
      `.pipe(Effect.catch(settingsFailure(changes.slug)));
    }
  );

  const updateProposalSettings = Effect.fn("EventStore.updateProposalSettings")(
    function* updateProposalSettings(
      options: typeof ProposalSettingsInput.Type
    ) {
      const { changes, id } = yield* decodeInput(
        "EventStore.updateProposalSettings",
        ProposalSettingsInput
      )(options);

      const start = sqlTimeOrNull(changes.proposalStartTime);
      const end = sqlTimeOrNull(changes.proposalEndTime);

      yield* sql`
        UPDATE event SET proposal_start_time = ${start}, proposal_end_time = ${end}
        WHERE id = ${id}
      `.pipe(storeFailure("EventStore.updateProposalSettings"));

      yield* sql`
        INSERT INTO event_proposal_settings (event_id, description, allow_anonymous_proposals)
        VALUES (${id}, ${changes.description}, ${Number(changes.allowAnonymousProposals)})
        ON CONFLICT (event_id) DO UPDATE SET
          description = excluded.description,
          allow_anonymous_proposals = excluded.allow_anonymous_proposals
      `.pipe(storeFailure("EventStore.updateProposalSettings"));

      if (changes.applyDatesToCategories) {
        yield* sql`
          UPDATE proposal_category SET start_time = ${start}, end_time = ${end}
          WHERE event_id = ${id}
        `.pipe(storeFailure("EventStore.updateProposalSettings"));
      }
    }
  );

  return EventStore.of({
    readSettingsDefaults,
    updateProposalSettings,
    updateSettings,
    listBySphere,
    listForFeed,
    listPublished,
    read,
    readBySlug,
    readInSphere,
    readProposalSettings,
    readSessionSpaceToggle,
    updateDates,
  });
});

export const EventStoreLive = Layer.effect(EventStore, makeEventStore);
