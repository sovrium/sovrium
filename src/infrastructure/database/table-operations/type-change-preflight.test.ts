/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildProbeQuery,
  formatTypeChangeRefusal,
  planTypeChangeProbes,
  resolveProbeIdColumn,
  selectUnconvertibleRows,
} from './type-change-preflight'
import type { Table } from '@/domain/models/app/tables'

/**
 * The live-column map shape `reconcileTableStructure` holds, narrowed to what
 * the planner reads.
 */
const liveColumns = (
  entries: Readonly<Record<string, string>>
): ReadonlyMap<string, { dataType: string }> =>
  new Map(Object.entries(entries).map(([name, dataType]) => [name, { dataType }]))

const tableWith = (fields: readonly object[]): Table =>
  ({ id: 1, name: 'readings', fields }) as unknown as Table

const snapshotWith = (fields: readonly object[]): { readonly tables: readonly object[] } => ({
  tables: [{ id: 1, name: 'readings', fields }],
})

describe('planTypeChangeProbes', () => {
  test('probes a column whose config field type moves into a judgeable family', () => {
    expect(
      planTypeChangeProbes({
        table: tableWith([{ id: 2, name: 'amount', type: 'integer' }]),
        existingColumns: liveColumns({ amount: 'TEXT' }),
        previousSchema: snapshotWith([{ id: 2, name: 'amount', type: 'single-line-text' }]),
      })
    ).toEqual([{ columnName: 'amount', targetFieldType: 'integer', target: 'integer' }])
  })

  test('scans nothing when no field type changed — the gate every existing recreate relies on', () => {
    // A constraint change, a primary-key reshape, an FK reconciliation and a
    // display-only edit all reach the same recreate with types untouched. If
    // this returned a probe, every one of those would start scanning rows and
    // could refuse a boot that has nothing to do with type coercion.
    expect(
      planTypeChangeProbes({
        table: tableWith([{ id: 2, name: 'amount', type: 'single-line-text', required: true }]),
        existingColumns: liveColumns({ amount: 'TEXT' }),
        previousSchema: snapshotWith([{ id: 2, name: 'amount', type: 'single-line-text' }]),
      })
    ).toEqual([])
  })

  test('ignores a sibling column whose type is unchanged', () => {
    expect(
      planTypeChangeProbes({
        table: tableWith([
          { id: 2, name: 'amount', type: 'integer' },
          { id: 3, name: 'note', type: 'single-line-text' },
        ]),
        existingColumns: liveColumns({ amount: 'TEXT', note: 'TEXT' }),
        previousSchema: snapshotWith([
          { id: 2, name: 'amount', type: 'single-line-text' },
          { id: 3, name: 'note', type: 'single-line-text' },
        ]),
      }).map((p) => p.columnName)
    ).toEqual(['amount'])
  })

  test('ignores a change WITHIN one family, where nothing converts', () => {
    expect(
      planTypeChangeProbes({
        table: tableWith([{ id: 2, name: 'amount', type: 'long-text' }]),
        existingColumns: liveColumns({ amount: 'TEXT' }),
        previousSchema: snapshotWith([{ id: 2, name: 'amount', type: 'single-line-text' }]),
      })
    ).toEqual([])
  })

  test('ignores a target family with no oracle', () => {
    expect(
      planTypeChangeProbes({
        table: tableWith([{ id: 2, name: 'amount', type: 'date' }]),
        existingColumns: liveColumns({ amount: 'TEXT' }),
        previousSchema: snapshotWith([{ id: 2, name: 'amount', type: 'single-line-text' }]),
      })
    ).toEqual([])
  })

  test('ignores a column being ADDED — there are no rows to judge', () => {
    expect(
      planTypeChangeProbes({
        table: tableWith([{ id: 2, name: 'amount', type: 'integer' }]),
        existingColumns: liveColumns({ label: 'TEXT' }),
        previousSchema: snapshotWith([{ id: 2, name: 'amount', type: 'single-line-text' }]),
      })
    ).toEqual([])
  })

  test('probes nothing without a previous snapshot, rather than guessing', () => {
    expect(
      planTypeChangeProbes({
        table: tableWith([{ id: 2, name: 'amount', type: 'integer' }]),
        existingColumns: liveColumns({ amount: 'TEXT' }),
      })
    ).toEqual([])
  })

  test('ignores a scalar source, whose conversion is a CAST rather than an input function', () => {
    // `numeric → integer` ROUNDS in Postgres rather than failing, so judging
    // `3.9` by `int4in` here would refuse an edit Postgres accepts. The input
    // function only governs a value arriving as TEXT.
    expect(
      planTypeChangeProbes({
        table: tableWith([{ id: 2, name: 'amount', type: 'integer' }]),
        existingColumns: liveColumns({ amount: 'NUMERIC' }),
        previousSchema: snapshotWith([{ id: 2, name: 'amount', type: 'decimal' }]),
      })
    ).toEqual([])
  })

  test('reads a Postgres live type too, so the read-only CLI modes can reuse the planner', () => {
    expect(
      planTypeChangeProbes({
        table: tableWith([{ id: 2, name: 'amount', type: 'integer' }]),
        existingColumns: liveColumns({ amount: 'character varying' }),
        previousSchema: snapshotWith([{ id: 2, name: 'amount', type: 'single-line-text' }]),
      }).map((p) => p.columnName)
    ).toEqual(['amount'])
  })

  test('probes nothing when the rebuild would declare the column as it already is', () => {
    // The declared type is a HINT, not the trigger: it is lossy on SQLite. Here
    // it earns its keep — the live column already holds integers, so nothing is
    // arriving through an input function.
    expect(
      planTypeChangeProbes({
        table: tableWith([{ id: 2, name: 'amount', type: 'integer' }]),
        existingColumns: liveColumns({ amount: 'INTEGER' }),
        previousSchema: snapshotWith([{ id: 2, name: 'amount', type: 'single-line-text' }]),
      })
    ).toEqual([])
  })
})

describe('formatTypeChangeRefusal', () => {
  const message = formatTypeChangeRefusal({
    tableName: 'readings',
    probe: { columnName: 'amount', targetFieldType: 'integer', target: 'integer' },
    rows: [
      { id: '2', value: '3.9' },
      { id: '3', value: 'not a number' },
    ],
  })

  test('names the table, the column, the target type and the row count', () => {
    expect(message).toContain('`readings.amount`')
    expect(message).toContain('cannot become integer')
    expect(message).toMatch(/\b2 rows\b/)
  })

  test('names each offending row by id AND by value', () => {
    expect(message).toContain('id 2: "3.9"')
    expect(message).toContain('id 3: "not a number"')
  })

  test('never names a row that converts cleanly', () => {
    // Without this the message would condemn the whole column and send the
    // operator to edit data that is already fine.
    expect(message).not.toMatch(/id 1\b/)
  })

  test('states the way out and that nothing was changed', () => {
    expect(message).toContain('Revert the field type, or clean these rows first.')
    expect(message).toContain('Nothing has been changed.')
  })

  test('renders the empty string visibly rather than as blank space', () => {
    expect(
      formatTypeChangeRefusal({
        tableName: 'readings',
        probe: { columnName: 'amount', targetFieldType: 'integer', target: 'integer' },
        rows: [{ id: '7', value: '' }],
      })
    ).toContain('id 7: ""')
  })

  test('says `1 row`, not `1 rows`', () => {
    expect(
      formatTypeChangeRefusal({
        tableName: 'readings',
        probe: { columnName: 'amount', targetFieldType: 'integer', target: 'integer' },
        rows: [{ id: '7', value: '' }],
      })
    ).toMatch(/^1 row in/)
  })

  test('summarises the remainder past the listing cap', () => {
    const many = formatTypeChangeRefusal({
      tableName: 'readings',
      probe: { columnName: 'amount', targetFieldType: 'integer', target: 'integer' },
      rows: Array.from({ length: 25 }, (_, i) => ({ id: String(i + 100), value: 'x' })),
    })
    expect(many).toMatch(/^25 rows in/)
    expect(many).toContain('… and 5 more row(s)')
  })
})

describe('the read-only scan', () => {
  test('excludes NULL in SQL, since it can never be at fault', () => {
    expect(
      buildProbeQuery({ physicalTableName: 'readings', idColumn: 'id', columnName: 'amount' })
    ).toBe(
      'SELECT id AS preflight_id, amount AS preflight_value FROM readings WHERE amount IS NOT NULL'
    )
  })

  test('quotes an identifier Postgres would not accept bare', () => {
    expect(
      buildProbeQuery({ physicalTableName: 'Order Items', idColumn: 'id', columnName: 'Total' })
    ).toContain('FROM "Order Items"')
  })

  test('keeps only the rows that cannot convert', () => {
    expect(
      selectUnconvertibleRows(
        [
          { preflight_id: 1, preflight_value: '42' },
          { preflight_id: 2, preflight_value: '3.9' },
          { preflight_id: 3, preflight_value: 'not a number' },
        ],
        'integer'
      )
    ).toEqual([
      { id: '2', value: '3.9' },
      { id: '3', value: 'not a number' },
    ])
  })

  test('identifies rows by `id`, falling back to `rowid` when there is none', () => {
    expect(resolveProbeIdColumn(new Map([['id', {}]]))).toBe('id')
    expect(resolveProbeIdColumn(new Map([['sku', {}]]))).toBe('rowid')
  })
})
