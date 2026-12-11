import { SessionId, SphereId, StoreError, UserId } from "@zagrajmy/core";
import { EventId } from "@zagrajmy/core/ids";
import type { PanelStats } from "@zagrajmy/core/panel/schemas";
import {
  PanelRole,
  ScheduledSession,
  SphereManager,
  SphereSettings,
  UNSCHEDULED_LIST_LIMIT,
  UnscheduledSession,
} from "@zagrajmy/core/panel/schemas";
import { PanelStore } from "@zagrajmy/core/ports/panel-store";
import { durationMinutes } from "@zagrajmy/core/proposal/durations";
import { Locale, translator } from "@zagrajmy/i18n";
import type { Translator } from "@zagrajmy/i18n";
import { DateTime, Effect, Layer, Option, Schema } from "effect";
import { SqlClient } from "effect/sql/SqlClient";

import {
  decodeFirst,
  decodeInput,
  decodeRows,
  pythonJson,
  SqlBool,
  SqlDateTime,
  storeFailure,
  toSqlDateTime,
} from "./rows.js";
import { ROW_BUDGET } from "./sql-fragments.js";

const SPHERE_MANAGER_BUDGET = 500;

const RoleInput = Schema.Struct({ sphereId: SphereId, userId: UserId });

const RoleRow = Schema.Struct({ role: Schema.String });

const ScheduledRow = Schema.Struct({
  ...ScheduledSession.fields,
  endTime: SqlDateTime,
  startTime: SqlDateTime,
});

const UnscheduledRow = Schema.Struct({
  categoryName: Schema.String,
  duration: Schema.String,
  facilitatorName: Schema.String,
  id: UnscheduledSession.fields.id,
  participantsLimit: Schema.Int,
  title: Schema.String,
});

const AnnouncementInput = Schema.Struct({
  eventName: Schema.String,
  placed: Schema.Boolean,
  recipientIds: Schema.Array(UserId),
  sessionId: SessionId,
  sessionTitle: Schema.String,
  url: Schema.String,
});

const LanguageRow = Schema.Struct({ language: Schema.String });

const UNRECORDED_LANGUAGE: Locale = "en";

const TITLE_MAX_LENGTH = 255;

const isLocale = Schema.is(Locale);

const truncated = (text: string) =>
  text.length > TITLE_MAX_LENGTH
    ? `${text.slice(0, TITLE_MAX_LENGTH - 1)}…`
    : text;

const acceptanceCopy = (
  t: Translator["t"],
  input: typeof AnnouncementInput.Type
) => ({
  body: input.placed
    ? t("Your proposal for %(event)s was accepted and added to the agenda.", {
        event: input.eventName,
      })
    : t(
        "Your proposal for %(event)s was accepted. It will appear on the agenda once the organizers give it a time and place.",
        { event: input.eventName }
      ),
  title: truncated(t("Accepted: %(session)s", { session: input.sessionTitle })),
});

const StatsRow = Schema.Struct({
  hostsCount: Schema.Int,
  pendingProposals: Schema.Int,
  roomsCount: Schema.Int,
  scheduledSessions: Schema.Int,
  totalProposals: Schema.Int,
});

const SphereSettingsRow = Schema.Struct({
  ...SphereSettings.fields,
  allowFacilitatorSessionEdit: SqlBool,
  eventCoverButtonsAtBottom: SqlBool,
  parleyEnabled: SqlBool,
  parleyEventsEnabled: SqlBool,
  parleyOrganizersEnabled: SqlBool,
  requireSessionSpace: SqlBool,
});

const CountRow = Schema.Struct({ count: Schema.Int });

export const makePanelStore = Effect.gen(function* makePanelStore() {
  const sql = yield* SqlClient;

  const roleOf = Effect.fn("PanelStore.roleOf")(function* roleOf(options: {
    readonly sphereId: SphereId;
    readonly userId: UserId;
  }) {
    const input = yield* decodeInput("PanelStore.roleOf", RoleInput)(options);

    const row = yield* sql`
      SELECT role FROM sphere_managers
      WHERE sphere_id = ${input.sphereId} AND user_id = ${input.userId}
      ORDER BY id LIMIT 1
    `.pipe(decodeFirst("PanelStore.roleOf", RoleRow));

    return row.pipe(
      Option.flatMap(({ role }) => Schema.decodeUnknownOption(PanelRole)(role))
    );
  });

  const eventStats = Effect.fn("PanelStore.eventStats")(function* eventStats(
    eventId: EventId
  ) {
    const id = yield* decodeInput("PanelStore.eventStats", EventId)(eventId);

    const rows = yield* sql`
      SELECT
        (SELECT COUNT(*) FROM session s JOIN proposal_category c ON c.id = s.category_id
          WHERE c.event_id = ${id} AND s.deleted_at IS NULL AND s.status = 'pending') AS pendingProposals,
        (SELECT COUNT(*) FROM session s JOIN proposal_category c ON c.id = s.category_id
          WHERE c.event_id = ${id} AND s.deleted_at IS NULL) AS totalProposals,
        (SELECT COUNT(DISTINCT s.presenter_id) FROM session s
          JOIN proposal_category c ON c.id = s.category_id
          WHERE c.event_id = ${id} AND s.deleted_at IS NULL) AS hostsCount,
        (SELECT COUNT(*) FROM session s
          WHERE s.event_id = ${id} AND s.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id)) AS scheduledSessions,
        (SELECT COUNT(*) FROM space WHERE event_id = ${id}) AS roomsCount
    `.pipe(decodeRows("PanelStore.eventStats", StatsRow));

    const stats: PanelStats = rows[0] ?? {
      hostsCount: 0,
      pendingProposals: 0,
      roomsCount: 0,
      scheduledSessions: 0,
      totalProposals: 0,
    };

    return stats;
  });

  const sphereManagers = Effect.fn("PanelStore.sphereManagers")(
    function* sphereManagers(sphereId: SphereId) {
      const id = yield* decodeInput(
        "PanelStore.sphereManagers",
        SphereId
      )(sphereId);

      return yield* sql`
        SELECT u.id AS id,
               CASE WHEN u.name = '' THEN u.username ELSE u.name END AS name
        FROM sphere_managers m JOIN user u ON u.id = m.user_id
        WHERE m.sphere_id = ${id} AND m.role = 'manager'
        ORDER BY u.name, m.id
        LIMIT ${SPHERE_MANAGER_BUDGET}
      `.pipe(decodeRows("PanelStore.sphereManagers", SphereManager));
    }
  );

  const scheduledSessions = Effect.fn("PanelStore.scheduledSessions")(
    function* scheduledSessions(eventId: EventId) {
      const id = yield* decodeInput(
        "PanelStore.scheduledSessions",
        EventId
      )(eventId);

      return yield* sql`
        SELECT s.id AS id, s.title AS title, COALESCE(sp.name, '') AS spaceName,
               a.start_time AS startTime, a.end_time AS endTime
        FROM agenda_item a
        JOIN session s ON s.id = a.session_id
        LEFT JOIN space sp ON sp.id = a.space_id
        WHERE s.event_id = ${id} AND s.deleted_at IS NULL
        ORDER BY a.start_time, s.id
        LIMIT ${ROW_BUDGET.scheduledSessions}
      `.pipe(decodeRows("PanelStore.scheduledSessions", ScheduledRow));
    }
  );

  const unscheduledSessions = Effect.fn("PanelStore.unscheduledSessions")(
    function* unscheduledSessions(eventId: EventId) {
      const id = yield* decodeInput(
        "PanelStore.unscheduledSessions",
        EventId
      )(eventId);

      const rows = yield* sql`
        SELECT s.id AS id, s.title AS title, s.facilitator_name AS facilitatorName,
               COALESCE(c.name, '') AS categoryName, s.duration AS duration,
               s.participants_limit AS participantsLimit
        FROM session s
        LEFT JOIN proposal_category c ON c.id = s.category_id
        WHERE s.event_id = ${id} AND s.deleted_at IS NULL
          AND s.status = 'accepted'
          AND NOT EXISTS (SELECT 1 FROM agenda_item a WHERE a.session_id = s.id)
        ORDER BY s.title, s.id
        LIMIT ${UNSCHEDULED_LIST_LIMIT + 1}
      `.pipe(decodeRows("PanelStore.unscheduledSessions", UnscheduledRow));

      return rows.map(({ duration, ...row }) => ({
        ...row,
        durationMinutes: durationMinutes(duration),
      }));
    }
  );

  const announceAcceptance = Effect.fn("PanelStore.announceAcceptance")(
    function* announceAcceptance(options: typeof AnnouncementInput.Type) {
      const input = yield* decodeInput(
        "PanelStore.announceAcceptance",
        AnnouncementInput
      )(options);

      const now = toSqlDateTime(yield* DateTime.now);
      const payload = pythonJson({ session_id: input.sessionId });

      yield* Effect.forEach(
        [...new Set(input.recipientIds)],
        (recipientId) =>
          Effect.gen(function* announceTo() {
            const recorded =
              yield* sql`SELECT language FROM user WHERE id = ${recipientId}`.pipe(
                decodeFirst("PanelStore.announceAcceptance", LanguageRow)
              );

            const locale = Option.match(recorded, {
              onNone: () => UNRECORDED_LANGUAGE,
              onSome: (row) =>
                isLocale(row.language) ? row.language : UNRECORDED_LANGUAGE,
            });

            const { body, title } = acceptanceCopy(translator(locale).t, input);

            yield* sql`
            INSERT INTO notification (kind, title, body, url, payload, creation_time, read_at, recipient_id)
            SELECT 'proposal_accepted', ${title}, ${body}, ${input.url}, ${payload}, ${now}, NULL, ${recipientId}
            WHERE NOT EXISTS (
              SELECT 1 FROM notification
              WHERE recipient_id = ${recipientId} AND kind = 'proposal_accepted'
                AND json_extract(payload, '$.session_id') = ${input.sessionId}
            )
          `.pipe(storeFailure("PanelStore.announceAcceptance"));
          }),
        { discard: true }
      );
    }
  );

  const sphereSettings = Effect.fn("PanelStore.sphereSettings")(
    function* sphereSettings(sphereId: SphereId) {
      return yield* sql`
        SELECT name, logo, logo_original_name AS logoOriginalName,
               allow_facilitator_session_edit AS allowFacilitatorSessionEdit,
               require_session_space AS requireSessionSpace,
               parley_enabled AS parleyEnabled,
               parley_organizers_enabled AS parleyOrganizersEnabled,
               parley_events_enabled AS parleyEventsEnabled,
               event_cover_buttons_at_bottom AS eventCoverButtonsAtBottom,
               encounters_policy AS encountersPolicy
        FROM sphere WHERE id = ${sphereId}
      `.pipe(
        decodeRows("PanelStore.sphereSettings", SphereSettingsRow),
        Effect.flatMap((rows) =>
          rows[0] === undefined
            ? Effect.fail(
                new StoreError({
                  operation: "PanelStore.sphereSettings",
                  reason: `no sphere ${String(sphereId)}`,
                })
              )
            : Effect.succeed(rows[0])
        )
      );
    }
  );

  const sphereEncounterCount = Effect.fn("PanelStore.sphereEncounterCount")(
    function* sphereEncounterCount(sphereId: SphereId) {
      const rows = yield* sql`
        SELECT COUNT(*) AS count FROM encounter WHERE sphere_id = ${sphereId}
      `.pipe(decodeRows("PanelStore.sphereEncounterCount", CountRow));

      return rows[0]?.count ?? 0;
    }
  );

  const updateSphereSettings = Effect.fn("PanelStore.updateSphereSettings")(
    function* updateSphereSettings(options: {
      readonly sphereId: SphereId;
      readonly changes: Omit<
        SphereSettings,
        "logo" | "logoOriginalName" | "name"
      >;
      readonly logo: Readonly<{ name: string; path: string }> | null;
    }) {
      const { changes, logo, sphereId } = options;

      yield* sql`
        UPDATE sphere SET
          allow_facilitator_session_edit = ${Number(changes.allowFacilitatorSessionEdit)},
          require_session_space = ${Number(changes.requireSessionSpace)},
          parley_enabled = ${Number(changes.parleyEnabled)},
          parley_organizers_enabled = ${Number(changes.parleyOrganizersEnabled)},
          parley_events_enabled = ${Number(changes.parleyEventsEnabled)},
          event_cover_buttons_at_bottom = ${Number(changes.eventCoverButtonsAtBottom)},
          encounters_policy = ${changes.encountersPolicy},
          logo = ${logo === null ? sql.literal("logo") : logo.path},
          logo_original_name = ${logo === null ? sql.literal("logo_original_name") : logo.name}
        WHERE id = ${sphereId}
      `.pipe(storeFailure("PanelStore.updateSphereSettings"));
    }
  );

  return PanelStore.of({
    sphereEncounterCount,
    sphereSettings,
    updateSphereSettings,
    announceAcceptance,
    eventStats,
    roleOf,
    scheduledSessions,
    sphereManagers,
    unscheduledSessions,
  });
});

export const PanelStoreLive = Layer.effect(PanelStore, makePanelStore);
