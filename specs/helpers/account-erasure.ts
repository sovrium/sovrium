/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { TEST_INTERNAL_SCHEDULER_TOKEN } from '@/specs/fixtures/test-constants'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'

/**
 * What the two erasure spec files share: what erasure reaches across the census
 * (`specs/account/erasure-coverage.spec.ts`) and what it removes from the file
 * stores (`specs/account/erasure-files.spec.ts`).
 */

/** Header carrying the internal shared secret that gates the purge sweep. */
export const purgeTriggerHeaders = {
  'X-Internal-Scheduler-Token': TEST_INTERNAL_SCHEDULER_TOKEN,
}

/**
 * Per-dialect SQL spellings. Four things differ and none is translated by the
 * test managers, which pass SQL through verbatim:
 *
 *   - Namespaces are real SCHEMAS on Postgres (`system.x`, `auth.x`) but flat
 *     name PREFIXES on SQLite (`system_x`, `auth_x`) — SQLite has no schemas.
 *   - "Now" is `now()` (`timestamptz`) vs an epoch-ms INTEGER.
 *   - `bytea` takes the hex-input literal; a SQLite `blob` takes `x'…'`.
 *   - `oauth_access_token.scopes` is `text[]` on Postgres and `TEXT` on SQLite.
 */
export const sqlFor = (dialect: DatabaseDialect) =>
  dialect === 'sqlite'
    ? {
        auth: (name: string) => `auth_${name}`,
        sys: (name: string) => `system_${name}`,
        now: String(Date.now()),
        pastErasure: String(Date.now() - 86_400_000),
        twoYearsAgo: String(Date.now() - 2 * 365 * 86_400_000),
        blob: (hex: string) => `x'${hex}'`,
        scopes: `'["read"]'`,
      }
    : {
        auth: (name: string) => `auth.${name}`,
        sys: (name: string) => `system.${name}`,
        now: 'now()',
        pastErasure: `now() - INTERVAL '1 day'`,
        twoYearsAgo: `now() - INTERVAL '2 years'`,
        blob: (hex: string) => `'\\x${hex}'::bytea`,
        scopes: `'{read}'`,
      }

/**
 * Quote a value as a SQL string literal.
 *
 * Seeds inline their values rather than binding them, because the two engines
 * disagree on placeholder syntax (`$1` vs `?`) and a spec that branched on that
 * as well would stop being readable as ONE workflow. Every value here is
 * test-authored or a fixture-minted UUID, so there is no injection surface; the
 * doubling is defence in depth.
 */
export const lit = (value: string) => `'${value.replace(/'/g, "''")}'`

/** `count(*)` arrives as a string on `pg` and a number on `node:sqlite`. */
export const count = (value: unknown) => Number(value)

/**
 * Every stored column, as `table.column`, in which some row names one of `ids`:
 * the whole database is read, so a table no spec thought of is seen too. The
 * entry an erasure leaves in the audit trail names the account it erased, on
 * purpose, and is left out.
 */
export const columnsNaming = async (
  executeQuery: ExecuteQueryFn,
  engine: DatabaseDialect,
  ids: readonly string[]
): Promise<readonly string[]> => {
  const { rows } = await executeQuery(
    engine === 'sqlite'
      ? `SELECT m.name AS relation, p.name AS col FROM sqlite_master m JOIN pragma_table_info(m.name) p WHERE m.type = 'table'`
      : `SELECT c.table_schema || '"."' || c.table_name AS relation, c.column_name AS col
           FROM information_schema.columns c JOIN information_schema.tables t
             ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
          WHERE c.table_schema IN ('public', 'system', 'auth')`
  )
  const columns = rows
    .map(({ relation, col }) => ({ relation: String(relation), col: String(col) }))
    .filter(({ relation }) => !relation.endsWith('audit_log'))
  const naming: string[] = []
  for (const { relation, col } of columns) {
    const cell = `CAST("${col}" AS TEXT)`
    const found = await executeQuery(
      `SELECT count(*) AS n FROM "${relation}" WHERE ${ids.map((id) => `${cell} LIKE '%${id}%'`).join(' OR ')}`
    )
    if (count(found.rows[0]?.['n']) > 0) naming.push(`${relation.replaceAll('"', '')}.${col}`)
  }
  return naming.toSorted()
}
