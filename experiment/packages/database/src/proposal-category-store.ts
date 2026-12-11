import {
  CategoryStats,
  EventId,
  ProposalCategory,
  ProposalCategoryId,
  ProposalCategoryStore,
  SessionField,
} from "@zagrajmy/core";
import { Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";
import type { Fragment } from "effect/sql/Statement";

import {
  decodeInput,
  decodeOne,
  decodeRows,
  SqlBool,
  SqlDateTime,
  SqlDuration,
  SqlJson,
  storeFailure,
  toSqlDateTime,
} from "./rows.js";
import { FieldOptionsJson } from "./shared-rows.js";
import { ROW_BUDGET } from "./sql-fragments.js";

const CategoryRow = Schema.Struct({
  ...ProposalCategory.fields,
  asksAvailability: SqlBool,
  durations: SqlJson(ProposalCategory.fields.durations),
  endTime: Schema.NullOr(SqlDateTime),
  offerClaimWindow: SqlDuration,
  startTime: Schema.NullOr(SqlDateTime),
});

export const SessionFieldRow = Schema.Struct({
  ...SessionField.fields,
  allowCustom: SqlBool,
  isMultiple: SqlBool,
  isPublic: SqlBool,
  options: FieldOptionsJson,
  showOnCards: SqlBool,
});

const FieldRequirementRow = Schema.Struct({
  ...SessionFieldRow.fields,
  isRequired: SqlBool,
});

export const SESSION_FIELD_COLUMNS = `
  f.id AS id, f.event_id AS eventId, f.name AS name, f.question AS question,
  f.slug AS slug, f.field_type AS fieldType, f.is_multiple AS isMultiple,
  f.allow_custom AS allowCustom, f.max_length AS maxLength, f."order" AS "order",
  f.help_text AS helpText, f.icon AS icon, f.is_public AS isPublic,
  f.show_on_cards AS showOnCards,
  (SELECT json_group_array(json_object('id', o.id, 'label', o.label, 'value', o.value, 'order', o."order")
     ORDER BY o."order", o.label)
   FROM session_field_option o WHERE o.field_id = f.id) AS options`;

const CATEGORY_COLUMNS = `
  c.asks_availability AS asksAvailability, c.id AS id, c.event_id AS eventId, c.name AS name, c.slug AS slug,
  c.description AS description, c.start_time AS startTime, c.end_time AS endTime,
  c.max_participants_limit AS maxParticipantsLimit,
  c.min_participants_limit AS minParticipantsLimit, c.durations AS durations,
  c.promotion_mode AS promotionMode, c.offer_claim_window AS offerClaimWindow`;

const ScopeInput = Schema.Struct({ eventId: EventId, id: ProposalCategoryId });

const SlugInput = Schema.Struct({ eventId: EventId, slug: Schema.String });

const CreateInput = Schema.Struct({
  eventId: EventId,
  name: Schema.String,
  slug: Schema.String,
});

const UpdateInput = Schema.Struct({
  changes: Schema.Struct({
    asksAvailability: Schema.Boolean,
    description: Schema.String,
    endTime: Schema.NullOr(Schema.DateTimeUtc),
    maxParticipantsLimit: Schema.Int,
    minParticipantsLimit: Schema.Int,
    name: Schema.String,
    startTime: Schema.NullOr(Schema.DateTimeUtc),
  }),
  id: ProposalCategoryId,
});

const IdRow = Schema.Struct({ id: Schema.Int });

const DAY_IN_MICROSECONDS = 86_400_000_000;

export const makeProposalCategoryStore = Effect.gen(
  function* makeProposalCategoryStore() {
    const sql = yield* SqlClient;
    const columns = sql.literal(CATEGORY_COLUMNS);

    const readWhere = (operation: string, key: string, where: Fragment) =>
      sql`SELECT ${columns} FROM proposal_category c WHERE ${where}`.pipe(
        decodeOne({
          entity: "ProposalCategory",
          key,
          operation,
          row: CategoryRow,
        })
      );

    const listByEvent = Effect.fn("ProposalCategoryStore.listByEvent")(
      function* listByEvent(eventId: EventId) {
        const valid = yield* decodeInput(
          "ProposalCategoryStore.listByEvent",
          EventId
        )(eventId);

        return yield* sql`
      SELECT ${columns} FROM proposal_category c WHERE c.event_id = ${valid}
      ORDER BY c.name, c.id LIMIT ${ROW_BUDGET.eventCategories}
    `.pipe(decodeRows("ProposalCategoryStore.listByEvent", CategoryRow));
      }
    );

    const readInEvent = Effect.fn("ProposalCategoryStore.readInEvent")(
      function* readInEvent(scope: typeof ScopeInput.Type) {
        const input = yield* decodeInput(
          "ProposalCategoryStore.readInEvent",
          ScopeInput
        )(scope);

        return yield* readWhere(
          "ProposalCategoryStore.readInEvent",
          String(input.id),
          sql`c.id = ${input.id} AND c.event_id = ${input.eventId}`
        );
      }
    );

    const readBySlug = Effect.fn("ProposalCategoryStore.readBySlug")(
      function* readBySlug(options: typeof SlugInput.Type) {
        const input = yield* decodeInput(
          "ProposalCategoryStore.readBySlug",
          SlugInput
        )(options);

        return yield* readWhere(
          "ProposalCategoryStore.readBySlug",
          input.slug,
          sql`c.slug = ${input.slug} AND c.event_id = ${input.eventId}`
        );
      }
    );

    const readRequirements = Effect.fn(
      "ProposalCategoryStore.readRequirements"
    )(function* readRequirements(categoryId: ProposalCategoryId) {
      const valid = yield* decodeInput(
        "ProposalCategoryStore.readRequirements",
        ProposalCategoryId
      )(categoryId);

      const fields = yield* sql`
      SELECT ${sql.literal(SESSION_FIELD_COLUMNS)}, r.is_required AS isRequired
      FROM session_field_requirement r JOIN session_field f ON f.id = r.field_id
      WHERE r.category_id = ${valid}
      ORDER BY r."order", f.name, r.id
      LIMIT ${ROW_BUDGET.eventFields}
    `.pipe(
        decodeRows(
          "ProposalCategoryStore.readRequirements",
          FieldRequirementRow
        )
      );

      return {
        sessionFields: fields.map(({ isRequired, ...field }) => ({
          field,
          isRequired,
        })),
      };
    });

    const stats = Effect.fn("ProposalCategoryStore.stats")(function* stats(
      eventId: EventId
    ) {
      const valid = yield* decodeInput(
        "ProposalCategoryStore.stats",
        EventId
      )(eventId);

      return yield* sql`
      SELECT c.id AS categoryId,
        COUNT(s.id) AS proposalsCount,
        COUNT(CASE WHEN s.status <> 'pending' THEN s.id END) AS acceptedCount
      FROM proposal_category c
      LEFT JOIN session s ON s.category_id = c.id
      WHERE c.event_id = ${valid}
      GROUP BY c.id ORDER BY c.id LIMIT ${ROW_BUDGET.eventCategories}
    `.pipe(decodeRows("ProposalCategoryStore.stats", CategoryStats));
    });

    const slugExists = Effect.fn("ProposalCategoryStore.slugExists")(
      function* slugExists(options: typeof SlugInput.Type) {
        const input = yield* decodeInput(
          "ProposalCategoryStore.slugExists",
          SlugInput
        )(options);

        const rows = yield* sql`
      SELECT c.id AS id FROM proposal_category c
      WHERE c.event_id = ${input.eventId} AND c.slug = ${input.slug} LIMIT 1
    `.pipe(decodeRows("ProposalCategoryStore.slugExists", IdRow));

        return rows.length > 0;
      }
    );

    const create = Effect.fn("ProposalCategoryStore.create")(function* create(
      options: typeof CreateInput.Type
    ) {
      const input = yield* decodeInput(
        "ProposalCategoryStore.create",
        CreateInput
      )(options);

      yield* sql`
      INSERT INTO proposal_category ${sql.insert({
        asks_availability: 0,
        description: "",
        durations: "[]",
        event_id: input.eventId,
        max_participants_limit: 0,
        min_participants_limit: 0,
        name: input.name,
        offer_claim_window: DAY_IN_MICROSECONDS,
        promotion_mode: "auto",
        slug: input.slug,
      })}
    `.pipe(storeFailure("ProposalCategoryStore.create"));

      return yield* readWhere(
        "ProposalCategoryStore.create",
        input.slug,
        sql`c.slug = ${input.slug} AND c.event_id = ${input.eventId}`
      ).pipe(storeFailure("ProposalCategoryStore.create"));
    });

    const update = Effect.fn("ProposalCategoryStore.update")(function* update(
      options: typeof UpdateInput.Type
    ) {
      const input = yield* decodeInput(
        "ProposalCategoryStore.update",
        UpdateInput
      )(options);

      const { changes } = input;

      yield* sql`
      UPDATE proposal_category SET ${sql.update({
        asks_availability: changes.asksAvailability ? 1 : 0,
        description: changes.description,
        end_time:
          changes.endTime === null ? null : toSqlDateTime(changes.endTime),
        max_participants_limit: changes.maxParticipantsLimit,
        min_participants_limit: changes.minParticipantsLimit,
        name: changes.name,
        start_time:
          changes.startTime === null ? null : toSqlDateTime(changes.startTime),
      })} WHERE id = ${input.id}
    `.pipe(storeFailure("ProposalCategoryStore.update"));
    });

    const hasProposals = Effect.fn("ProposalCategoryStore.hasProposals")(
      function* hasProposals(id: ProposalCategoryId) {
        const valid = yield* decodeInput(
          "ProposalCategoryStore.hasProposals",
          ProposalCategoryId
        )(id);

        const rows = yield* sql`
      SELECT s.id AS id FROM session s WHERE s.category_id = ${valid} LIMIT 1
    `.pipe(decodeRows("ProposalCategoryStore.hasProposals", IdRow));

        return rows.length > 0;
      }
    );

    const remove = Effect.fn("ProposalCategoryStore.delete")(function* remove(
      id: ProposalCategoryId
    ) {
      const valid = yield* decodeInput(
        "ProposalCategoryStore.delete",
        ProposalCategoryId
      )(id);

      yield* sql`DELETE FROM session_field_requirement WHERE category_id = ${valid}`.pipe(
        storeFailure("ProposalCategoryStore.delete")
      );

      yield* sql`DELETE FROM proposal_category WHERE id = ${valid}`.pipe(
        storeFailure("ProposalCategoryStore.delete")
      );
    });

    return ProposalCategoryStore.of({
      create,
      delete: remove,
      hasProposals,
      listByEvent,
      slugExists,
      update,
      readBySlug,
      readInEvent,
      readRequirements,
      stats,
    });
  }
);

export const ProposalCategoryStoreLive = Layer.effect(
  ProposalCategoryStore,
  makeProposalCategoryStore
);
