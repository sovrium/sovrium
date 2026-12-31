/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Parity guard between the DDL and `domain/models/app/tables/system-fields.ts`.
 *
 * `INTRINSIC_TABLE_COLUMNS` is consumed by config validation to decide which
 * field references are exempt from the "must appear in `fields[]`" rule. If the
 * DDL ever grows a fifth intrinsic column and that constant is not updated, the
 * validator would reject a reference to a column that genuinely exists — a
 * false rejection that refuses to start a working app.
 *
 * A comment asking the next author to keep two lists in step is checked by
 * nothing; this test is. It generates a REAL `CREATE TABLE` for a table that
 * declares no fields at all, so every column in the output is intrinsic by
 * construction, and compares the emitted names against the constant.
 */

import { describe, expect, test } from 'bun:test'
import { INTRINSIC_TABLE_COLUMNS } from '@/domain/models/app/tables/system-fields'
import { buildTablePrimaryKeyTypesMap } from './column-generators'
import { generateCreateTableSQL } from './create-table-sql'
import type { Table } from '@/domain/models/app/tables'

/**
 * Pull the column names out of a `CREATE TABLE` body.
 *
 * Takes the first token of each top-level definition line and drops the
 * table-level constraint clauses, which are not columns.
 */
const columnNamesOf = (sql: string): readonly string[] => {
  const body = sql.slice(sql.indexOf('(') + 1, sql.lastIndexOf(')'))
  return body
    .split(',\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => line.split(/\s+/)[0] ?? '')
    .filter(
      (name) =>
        !['PRIMARY', 'FOREIGN', 'UNIQUE', 'CHECK', 'CONSTRAINT'].includes(name.toUpperCase())
    )
}

describe('intrinsic column parity', () => {
  test('a field-less table emits exactly INTRINSIC_TABLE_COLUMNS', () => {
    const table = { id: 1, name: 'parity_probe', fields: [] } as unknown as Table

    const emitted = columnNamesOf(
      generateCreateTableSQL(table, {
        dialect: 'sqlite',
        tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([table]),
      })
    )

    // Positional: the constant documents itself as being in emission order.
    expect(emitted).toEqual([...INTRINSIC_TABLE_COLUMNS])
  })

  test('declaring a field of the same name suppresses the intrinsic column', () => {
    // Guards the other direction: the intrinsic columns are conditional, so the
    // constant describes names that MAY exist, never names that always do.
    const table = {
      id: 1,
      name: 'parity_probe',
      fields: [{ id: 1, name: 'created_at', type: 'created-at' }],
    } as unknown as Table

    const emitted = columnNamesOf(
      generateCreateTableSQL(table, {
        dialect: 'sqlite',
        tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([table]),
      })
    )

    // Set-equal, NOT positional: a DECLARED `created_at` is emitted in the
    // declared-field block after the intrinsic ones, so it lands last. The
    // column set is unchanged, which is what the constant claims.
    expect([...emitted].sort()).toEqual([...INTRINSIC_TABLE_COLUMNS].sort())
    // Exactly one `created_at` — the declared field, not a duplicate.
    expect(emitted.filter((n) => n === 'created_at')).toHaveLength(1)
  })

  test('a declared field outside the intrinsic set is additive', () => {
    // Confirms the extractor is actually reading columns rather than always
    // returning the intrinsic four — without this, the two tests above would
    // pass against a broken parser.
    const table = {
      id: 1,
      name: 'parity_probe',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
    } as unknown as Table

    const emitted = columnNamesOf(
      generateCreateTableSQL(table, {
        dialect: 'sqlite',
        tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([table]),
      })
    )

    expect(emitted).toEqual([...INTRINSIC_TABLE_COLUMNS, 'title'])
  })
})
