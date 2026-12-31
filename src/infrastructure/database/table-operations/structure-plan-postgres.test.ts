/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the start decides on PostgreSQL, over a catalog given by hand: the plan
 * only reads. The statements themselves run in the migration specs.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { stampRecordLanguages } from '../sql/sql-translatable-columns'
import { buildTablePrimaryKeyTypesMap } from './column-generators'
import { rebuildTable } from './rebuild-table'
import { planStructure } from './structure-plan'
import type { Table } from '@/domain/models/app/tables'

const table = (...fields: readonly object[]): Table =>
  ({ id: 1, name: 'invoices', fields }) as unknown as Table

type Column = readonly [name: string, dataType: string, columnDefault?: string]

const liveOf = (columns: readonly Column[]) =>
  new Map(
    columns.map(([name, dataType, columnDefault]) => [
      name,
      { dataType, isNullable: 'YES', columnDefault: columnDefault ?? null },
    ])
  )

/** A PostgreSQL that answers a filled column, a `text` one in any new table, and one row. */
const answering = (run: string[] = []) => ({
  dialect: 'postgres' as const,
  unsafe: async (sql: string): Promise<readonly unknown[]> => {
    run.push(sql)
    if (sql.includes('information_schema.columns'))
      return [{ column_name: 'note', data_type: 'text', is_nullable: 'YES', column_default: null }]
    if (/\bCOUNT\(/i.test(sql)) return [{ count: 1 }]
    if (sql.startsWith('SELECT 1 AS held')) return [{ held: 1 }]
    return []
  },
})

const planOf = (edited: Table, live: readonly Column[], previous: Table = edited) =>
  Effect.runPromise(
    planStructure({
      ...{ tx: answering(), table: edited, source: 'invoices', physicalTableName: 'invoices' },
      existingColumns: liveOf(live),
      previousSchema: { tables: [previous] },
      tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([edited]),
    })
  )

const HOURS = { id: 1, name: 'hours', type: 'integer' }
const ISSUED = { id: 2, name: 'issued', type: 'date', default: 'today' }
const TOTAL = {
  ...{ id: 3, name: 'total', type: 'formula' },
  ...{ formula: 'hours * 2', resultType: 'number' },
}
const LIVE: readonly Column[] = [
  ['id', 'integer'],
  ['created_at', 'timestamp with time zone'],
  ['updated_at', 'timestamp with time zone'],
  ['deleted_at', 'timestamp with time zone'],
  ['hours', 'integer'],
]

describe('planStructure on PostgreSQL', () => {
  test('a date default an earlier version wrote as a word is corrected in place', async () => {
    const plan = await planOf(table(HOURS, ISSUED), [...LIVE, ['issued', 'date', "'today'::date"]])
    expect(plan.road).toBe('alter')
    expect(plan.statements.join()).toMatch(/ALTER COLUMN issued SET DEFAULT/)
  })

  test('a table whose correction stands aside is not altered either', async () => {
    const plan = await planOf(table(HOURS, ISSUED, TOTAL), [
      ...LIVE,
      ['issued', 'date', "'today'::date"],
      ['total', 'text'],
      ['legacy', 'text'],
    ])
    expect(plan).toMatchObject({ road: 'none', statements: [], stoodAside: true })
    expect(plan.warnings[0]).toContain('`legacy`')
  })
})

describe('rebuildTable on PostgreSQL', () => {
  const NOTE = { id: 1, name: 'note', type: 'long-text' }

  const copyOf = async (previous: object) => {
    const run: string[] = []
    const [edited] = stampRecordLanguages(
      [{ ...table(NOTE), allowDestructive: true } as Table],
      ['en', 'fr']
    ) as readonly [Table]
    await Effect.runPromise(
      rebuildTable({
        ...{ tx: answering(run), table: edited },
        existingColumns: liveOf([...LIVE, ['note', 'jsonb']]),
        previousSchema: { tables: [table(HOURS, previous)] },
        inputs: { tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([edited]) },
      })
    )
    return run.find((sql) => /INSERT INTO/i.test(sql))
  }

  test('a field that stops being translatable is copied in one language', async () => {
    expect(await copyOf({ ...NOTE, translatable: true })).toContain('note->>')
  })

  test('a field that held any other JSON is copied as its text', async () => {
    expect(await copyOf({ ...NOTE, type: 'json' })).toContain("note #>> '{}'")
  })
})
