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
import { buildTablePrimaryKeyTypesMap } from './column-generators'
import { generateCreateTableSQL } from './create-table-sql'
import { planStructure } from './structure-plan'
import { migrateExistingTableEffect } from './table-migrate-effects'
import { mayCopyForValues } from './value-rewrites'
import type { Table } from '@/domain/models/app/tables'

const TITLE = { id: 1, name: 'title', type: 'single-line-text' }
const KIND = { id: 2, name: 'kind', type: 'single-select', options: ['Call', 'Email'] }
const WEIGHT = { id: 3, name: 'weight', type: 'single-line-text' }
const FEE = {
  ...{ id: 4, name: 'fee', type: 'formula' },
  ...{ formula: 'LENGTH(title) * 2', resultType: 'number' },
}
const ADDED_ON = { id: 5, name: 'added_on', type: 'created-at' }

const jobs = (fields: readonly object[], extra: object = {}): Table =>
  ({ id: 1, name: 'jobs', fields, ...extra }) as unknown as Table

const before = jobs([TITLE, KIND, WEIGHT, FEE])
const FIRST_DAY = '2020-01-02T03:04:05.000Z'

/** One edit of the jobs over two records: its plan, then what the start leaves. */
const edit = async (after: Table, weight = '7') => {
  const db = new Database(':memory:')
  const tx = sqliteTransactionLike(db)
  db.run(
    generateCreateTableSQL(before, {
      dialect: 'sqlite',
      tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([before]),
    })
  )
  db.query(
    `INSERT INTO jobs (title, kind, weight, created_at) VALUES ('a', 'Call', '42', ?), ('b', 'Email', ?, ?)`
  ).run(FIRST_DAY, weight, FIRST_DAY)
  const params = {
    ...{ tx, table: after, source: 'jobs', physicalTableName: 'jobs' },
    existingColumns: await Effect.runPromise(getExistingColumns(tx, 'jobs')),
    previousSchema: { tables: [before] },
    tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([after]),
  }
  const plan = await Effect.runPromise(planStructure(params))
  const outcome = await Effect.runPromiseExit(migrateExistingTableEffect(params))
  const rows = db.query('SELECT * FROM jobs ORDER BY id').all() as readonly Record<
    string,
    unknown
  >[]
  return { plan, started: outcome._tag === 'Success', rows, params }
}

describe('values that change beside other edits', () => {
  test('a field renamed with a choice respelled keeps its values under both', async () => {
    const { plan, rows } = await edit(
      jobs([TITLE, { ...KIND, name: 'channel', options: ['CALL', 'Email'] }, WEIGHT, FEE])
    )
    expect(plan).toMatchObject({ road: 'rebuild', refusals: [] })
    expect(rows.map((row) => row['channel'])).toEqual(['CALL', 'Email'])
  })

  test('a field renamed without a choice records hold is refused under its new name', async () => {
    const after = jobs([TITLE, { ...KIND, name: 'channel', options: ['Email'] }, WEIGHT, FEE])
    const { plan, started, rows } = await edit(after)
    expect(plan.rewrites.refusals.join()).toContain('`jobs.channel` no longer offers a choice')
    expect(started).toBe(false)
    expect(rows.map((row) => row['kind'])).toEqual(['Call', 'Email'])
  })

  test('a text field renamed and made a number is converted when every value fits', async () => {
    const { started, rows } = await edit(
      jobs([TITLE, KIND, { ...WEIGHT, name: 'mass', type: 'integer' }, FEE])
    )
    expect(started).toBe(true)
    expect(rows.map((row) => row['mass'])).toEqual([42, 7])
  })

  test('a text field renamed and made a number is refused, or cleared where the table allows it', async () => {
    const fields = [TITLE, KIND, { ...WEIGHT, name: 'mass', type: 'integer' }, FEE]
    const refused = await edit(jobs(fields), 'heavy')
    expect(refused.plan.refusals.join()).toContain('`jobs.weight` cannot become integer')
    expect(refused.started).toBe(false)
    expect(refused.rows.map((row) => row['weight'])).toEqual(['42', 'heavy'])
    const cleared = await edit(jobs(fields, { allowDestructive: true }), 'heavy')
    expect(cleared.plan.rewrites.losses.join()).toContain('`heavy`')
    expect(cleared.rows.map((row) => row['mass'])).toEqual([42, null])
  })

  test('a rename, a choice that goes, a changed formula and an added date go through one rebuild', async () => {
    const { plan, rows } = await edit(
      jobs(
        [
          TITLE,
          { ...KIND, options: ['Email'] },
          { ...WEIGHT, name: 'remark' },
          { ...FEE, formula: 'LENGTH(title) * 3' },
          ADDED_ON,
        ],
        { allowDestructive: true }
      )
    )
    expect(plan.road).toBe('rebuild')
    expect(rows[0]).toMatchObject({ kind: null, remark: '42', fee: 3, added_on: FIRST_DAY })
    expect(rows[1]).toMatchObject({ kind: 'Email', remark: '7', fee: 3, added_on: FIRST_DAY })
  })

  test('a choice field in the place of a formula starts empty, and the reverse asks', async () => {
    const chosen = { ...KIND, id: FEE.id, name: 'fee', options: ['2'] }
    const typed = await edit(jobs([TITLE, KIND, WEIGHT, chosen]))
    expect(typed.plan.rewrites.changes).toEqual([])
    expect(typed.rows.map((row) => row['fee'])).toEqual([null, null])
    const worked = jobs([TITLE, { ...FEE, id: KIND.id, name: 'kind' }, WEIGHT, FEE])
    await expect(edit(worked)).rejects.toThrow('`kind` is now worked out')
  })
})

describe('mayCopyForValues', () => {
  test('is read from the two definitions, and not asked by a plain rename', async () => {
    const asks = async (weight: object, kind: object = KIND) => {
      const { params } = await edit(jobs([TITLE, kind, weight, FEE]))
      return mayCopyForValues(params)
    }
    expect(await asks({ ...WEIGHT, name: 'remark' })).toBe(false)
    expect(await asks({ ...WEIGHT, type: 'integer' })).toBe(false)
    expect(await asks({ ...WEIGHT, name: 'mass', type: 'integer' })).toBe(true)
    expect(await asks(WEIGHT, { ...KIND, options: ['Email'] })).toBe(true)
  })
})
