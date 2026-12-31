/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { sqliteTransactionLike } from '../sql/dialect-ddl'
import { getExistingColumns } from '../sql/sql-execution'
import { addedRecordDates } from './added-record-dates'
import { planValueChanges } from './value-change-plan'
import type { Table } from '@/domain/models/app/tables'

const kind = (options: readonly string[], more: object = {}) => ({
  id: 1,
  name: 'kind',
  type: 'single-select',
  options,
  ...more,
})

const steps = (field: object, allowDestructive?: true): Table =>
  ({
    id: 1,
    name: 'steps',
    fields: [field],
    ...(allowDestructive === undefined ? {} : { allowDestructive }),
  }) as unknown as Table

/** The plan of a change from `before` to `table`, over steps holding Call, Call and Email, or `typed`. */
const plan = async (
  before: object,
  table: Table,
  typed: readonly string[] = ['Call', 'Call', 'Email']
) => {
  const db = new Database(':memory:')
  db.exec('CREATE TABLE steps (id INTEGER PRIMARY KEY, kind TEXT, created_at TEXT)')
  for (const held of [...typed, null]) db.query('INSERT INTO steps (kind) VALUES (?)').run(held)
  const tx = sqliteTransactionLike(db)
  const existingColumns = await Effect.runPromise(getExistingColumns(tx, 'steps'))
  const previousSchema = { tables: [{ id: 1, name: 'steps', fields: [before] }] }
  return Effect.runPromise(
    planValueChanges({ tx, table, source: 'steps', existingColumns, previousSchema })
  )
}

describe('planValueChanges', () => {
  test('a choice records hold stops the migration of a table that keeps its values', async () => {
    const { changes, refusals } = await plan(kind(['Call', 'Email']), steps(kind(['Email'])))
    expect(changes).toEqual([])
    expect(refusals.join('\n')).toContain('in 2 rows: `Call`')
    expect(refusals.join('\n')).toContain('Nothing has been changed.')
  })

  test('a table that lets values go names the ones cleared', async () => {
    const { changes, losses, refusals } = await plan(
      kind(['Call', 'Email']),
      steps(kind(['Email']), true)
    )
    expect(refusals).toEqual([])
    expect(changes).toHaveLength(1)
    expect(losses).toEqual([
      'would clear `steps.kind` in 2 rows, whose value is no longer offered: `Call`',
    ])
  })

  test('a required field with no default stops it whatever the table allows', async () => {
    const { refusals } = await plan(
      kind(['Call', 'Email'], { required: true }),
      steps(kind(['Email'], { required: true }), true)
    )
    expect(refusals.join('\n')).toContain('`required` with no `default`')
  })

  test('a choice respelled is rewritten without any permission', async () => {
    const { changes, losses, refusals } = await plan(
      kind(['Call', 'Email']),
      steps(kind(['CALL', 'Email']))
    )
    expect([losses, refusals]).toEqual([[], []])
    expect(changes[0]?.values.find(({ held }) => held === 'Call')?.outcome.becomes).toBe('CALL')
  })

  test('a value the new type holds only in part is told apart from one it does not hold', async () => {
    const text = { id: 1, name: 'kind', type: 'single-line-text' }
    const day = { ...text, type: 'date' }
    const typed = ['2026-01-02T03:04:05Z', '2026-01-05', 'soon']
    const stopped = await plan(text, steps(day), typed)
    expect(stopped.changes).toEqual([])
    expect(stopped.refusals).toEqual([
      [
        '`steps.kind` cannot become date: the existing data holds a value it does not accept in 1 row: `soon`; and it can hold only part of the value the existing data holds in 1 row: `2026-01-02T03:04:05Z`',
        'Revert the field type, change these rows first, or set `allowDestructive: true` on the table to clear them, or keep the nearest value date can hold.',
        'Nothing has been changed.',
      ].join('\n'),
    ])
    expect((await plan(text, steps(day, true), typed)).losses).toEqual([
      'would clear `steps.kind` in 1 row, whose value does not fit date: `soon`',
      'would change `steps.kind` in 1 row to the nearest value date can hold: `2026-01-02T03:04:05Z`',
    ])
  })

  test('a field whose choices all stay is not read', async () => {
    const { changes } = await plan(kind(['Call', 'Email']), steps(kind(['Email', 'Call', 'Visit'])))
    expect(changes).toEqual([])
  })
})

describe('addedRecordDates', () => {
  test('names the dates added to the table, each with the column of the row it starts from', () => {
    const column = { dataType: 'text', isNullable: 'YES', columnDefault: null }
    const existingColumns = new Map([
      ['id', column],
      ['created_at', column],
    ]) as unknown as Parameters<typeof addedRecordDates>[0]['existingColumns']
    const table = steps({ id: 1, name: 'added_on', type: 'created-at' })
    expect([...addedRecordDates({ table, existingColumns })]).toEqual([['added_on', 'created_at']])
  })
})
