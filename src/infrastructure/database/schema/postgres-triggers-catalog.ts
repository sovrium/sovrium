/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the database triggers step reads back from PostgreSQL's catalogue: the
 * triggers of the engine's `_sovrium_` name shape on the app's relations, and
 * the fingerprint of everything the step makes (those triggers as the
 * catalogue defines them and whether each is enabled, the guard's functions,
 * and the trigger context schema). Every name reaches these queries as a bound
 * value.
 */

import { createHash } from 'node:crypto'
import { Effect } from 'effect'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import { contextFingerprint } from './postgres-functions-catalog'
import { GUARD_FUNCTIONS } from './postgres-triggers-ddl'

type Row = Readonly<Record<string, unknown>>

/** A trigger of the `_sovrium_` name shape on a relation of `public`. */
export interface EngineShapedTrigger {
  readonly name: string
  readonly relation: string
}

/** Every trigger of the `_sovrium_` name shape on a relation of `public`. */
export const engineShapedTriggers = (
  tx: TransactionLike
): Effect.Effect<readonly EngineShapedTrigger[], SQLExecutionError> =>
  executeSQL(
    tx,
    `SELECT t.tgname AS "name", c.relname AS "relation" FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND NOT t.tgisinternal AND left(t.tgname, 9) = '_sovrium_'
      ORDER BY 2, 1`
  ).pipe(
    Effect.map((rows) =>
      (rows as readonly Row[]).map((row) => ({
        name: String(row['name']),
        relation: String(row['relation']),
      }))
    )
  )

/**
 * The hash of everything the step makes, as the catalogue holds it: each
 * `_sovrium_` trigger's definition and enabled state, the guard's functions,
 * and the trigger context schema (`contextFingerprint`). A trigger dropped,
 * disabled or changed by hand changes it.
 */
export const triggersCatalogue = (
  tx: TransactionLike,
  context: string | undefined
): Effect.Effect<string, SQLExecutionError> =>
  Effect.gen(function* () {
    const triggers = yield* executeSQL(
      tx,
      `SELECT coalesce(string_agg("def", E'\\n' ORDER BY "def"), '') AS "defs" FROM (
         SELECT c.relname || ':' || t.tgenabled::text || ':' || pg_get_triggerdef(t.oid) AS "def"
           FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND NOT t.tgisinternal AND left(t.tgname, 9) = '_sovrium_'
         UNION ALL
         SELECT 'g:' || pg_get_functiondef(p.oid) FROM pg_proc p
          WHERE p.pronamespace = to_regnamespace('system')
            AND p.proname IN (SELECT jsonb_array_elements_text($1::text::jsonb))
       ) AS "d"`,
      [JSON.stringify(GUARD_FUNCTIONS)]
    )
    const schema = context === undefined ? '' : yield* contextFingerprint(tx, context)
    return createHash('sha256')
      .update(`${String((triggers[0] as Row | undefined)?.['defs'] ?? '')}\n${schema}`)
      .digest('hex')
  })
