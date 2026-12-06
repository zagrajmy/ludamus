import type { SqlClient } from "effect/sql/SqlClient";

import { ROW_BUDGET } from "./sql-fragments.js";

export const sessionHostIdsStatement = (sql: SqlClient, sessionId: number) =>
  sql`SELECT s.presenter_id AS id FROM session s
      WHERE s.id = ${sessionId} AND s.presenter_id IS NOT NULL
    UNION
    SELECT f.user_id AS id FROM session_facilitators sf
      JOIN facilitator f ON f.id = sf.facilitator_id
      WHERE sf.session_id = ${sessionId} AND f.user_id IS NOT NULL AND f.deleted_at IS NULL
    ORDER BY id LIMIT ${ROW_BUDGET.panelFacilitators + 1}`;
