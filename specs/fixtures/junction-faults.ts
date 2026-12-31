/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { DatabaseDialect } from './dialect-parameterize'
import type { ExecuteQueryFn } from './types'

/**
 * Make the database refuse ONE many-to-many link, so a write fails half-way.
 *
 * A single-record write stores its base row first and its many-to-many links
 * after, and the API checks every link target before the first statement runs —
 * so no request can make the link write fail on its own: a missing target is
 * refused before anything is written. This installs a storage-level fault
 * instead: a trigger on the link table that aborts the insert of the pair whose
 * `column` holds `refusedId`. The target row exists and passes the API's check;
 * only the database refuses the link, after the base row has been written.
 *
 * Name the refused id as the SECOND link of the write, so the first link has
 * also been written when the failure arrives — a fault that fires before any
 * write proves nothing about rollback.
 */
export async function refuseOneJunctionInsert(
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  fault: { readonly junction: string; readonly column: string; readonly refusedId: number }
): Promise<void> {
  const { junction, column, refusedId } = fault
  if (dialect === 'sqlite') {
    await executeQuery(`
      CREATE TRIGGER refuse_one_link BEFORE INSERT ON ${junction}
      WHEN NEW.${column} = ${refusedId}
      BEGIN SELECT RAISE(ABORT, 'link refused by the test fault'); END
    `)
    return
  }
  await executeQuery(`
    CREATE FUNCTION refuse_one_link() RETURNS trigger AS $$
    BEGIN
      IF NEW.${column} = ${refusedId} THEN
        RAISE EXCEPTION 'link refused by the test fault';
      END IF;
      RETURN NEW;
    END
    $$ LANGUAGE plpgsql
  `)
  await executeQuery(`
    CREATE TRIGGER refuse_one_link BEFORE INSERT ON ${junction}
    FOR EACH ROW EXECUTE FUNCTION refuse_one_link()
  `)
}

/** Lift the fault, so a control write can prove the table accepts the same links. */
export async function liftJunctionFault(
  executeQuery: ExecuteQueryFn,
  dialect: DatabaseDialect,
  junction: string
): Promise<void> {
  await executeQuery(
    dialect === 'sqlite'
      ? 'DROP TRIGGER refuse_one_link'
      : `DROP TRIGGER refuse_one_link ON ${junction}`
  )
}
