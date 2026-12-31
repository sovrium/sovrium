/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Values that change beside a rename, a formula and an added date, on
 * PostgreSQL: its casts, its generated columns and its policies decide here.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Cause, Effect, Exit } from 'effect'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { getExistingColumns, postgresTransactionLike } from '../sql/sql-execution'
import { buildTablePrimaryKeyTypesMap } from './column-generators'
import { generateCreateTableSQL } from './create-table-sql'
import { planStructure, type StructurePlan } from './structure-plan'
import { migrateExistingTableEffect } from './table-migrate-effects'
import type { Table } from '@/domain/models/app/tables'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'value-rewrites.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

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

/** What an effect answers, or the sentence it stops with. */
const settled = async <A>(effect: Effect.Effect<A, unknown>) => {
  const exit = await Effect.runPromiseExit(effect)
  return Exit.isSuccess(exit)
    ? { value: exit.value, stopped: undefined }
    : { value: undefined, stopped: String(Cause.squash(exit.cause)) }
}

describe.skipIf(!dockerReachable)('values that change beside other edits, on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    client = new SQL(container.getConnectionUri(), { max: 1 })
    await client.unsafe('CREATE ROLE app_owner')
    await client.unsafe('GRANT ALL ON SCHEMA public TO app_owner')
  }, 120_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  beforeEach(async () => {
    await client.unsafe('RESET ROLE')
    await client.unsafe('DROP TABLE IF EXISTS jobs CASCADE')
    await client.unsafe(
      generateCreateTableSQL(before, {
        dialect: 'postgres',
        tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([before]),
      })
    )
    await client.unsafe(
      `INSERT INTO jobs (title, kind, weight, created_at)
       VALUES ('a', 'Call', '42', '${FIRST_DAY}'), ('b', 'Email', '7', '${FIRST_DAY}')`
    )
  })

  const rows = async (): Promise<readonly Record<string, unknown>[]> => {
    await client.unsafe('RESET ROLE')
    return client.unsafe('SELECT * FROM jobs ORDER BY id')
  }

  /** The plan of an edit, and what stops its start; the start's writes are kept. */
  const edit = async (after: Table) => {
    const tx = postgresTransactionLike(client)
    const params = {
      ...{ tx, table: after, source: 'jobs', physicalTableName: 'jobs' },
      existingColumns: await Effect.runPromise(getExistingColumns(tx, 'jobs')),
      previousSchema: { tables: [before] },
      tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap([after]),
    }
    const plan = await settled(planStructure(params))
    const start = await settled(migrateExistingTableEffect(params))
    return { plan: plan.value as StructurePlan, planStopped: plan.stopped, stopped: start.stopped }
  }

  test('a field renamed and made a choice, a number or a list keeps the values that fit', async () => {
    const { stopped } = await edit(
      jobs([
        TITLE,
        { ...KIND, name: 'channels', type: 'multi-select' },
        { ...WEIGHT, name: 'mass', type: 'integer' },
        FEE,
      ])
    )
    expect(stopped).toBeUndefined()
    expect((await rows()).map((row) => [row['channels'], row['mass']])).toEqual([
      [['Call'], 42],
      [['Email'], 7],
    ])
  })

  test('a field renamed and made a number stops on a value that is none, in the plan and at the start', async () => {
    await client.unsafe(`UPDATE jobs SET weight = 'heavy' WHERE title = 'b'`)
    const fields = [TITLE, KIND, { ...WEIGHT, name: 'mass', type: 'integer' }, FEE]
    const { plan, stopped } = await edit(jobs(fields))
    expect(plan.refusals.join()).toContain('`jobs.weight` cannot become integer')
    expect(stopped).toContain('`jobs.weight` cannot become integer')
    expect((await rows()).map((row) => row['weight'])).toEqual(['42', 'heavy'])
    const allowed = await edit(jobs(fields, { allowDestructive: true }))
    expect(allowed.stopped).toBeUndefined()
    expect((await rows()).map((row) => row['mass'])).toEqual([42, null])
  })

  test('a rename, a choice that goes, a changed formula and an added date go through one rebuild', async () => {
    const { plan, stopped } = await edit(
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
    expect(stopped).toBeUndefined()
    const [first] = await rows()
    expect(first).toMatchObject({ kind: null, remark: '42', added_on: new Date(FIRST_DAY) })
    expect(Number(first?.['fee'])).toBe(3)
  })

  test('a choice field in the place of a formula starts empty', async () => {
    const chosen = { ...KIND, id: FEE.id, name: 'fee', options: ['2'] }
    const { plan, stopped } = await edit(jobs([TITLE, KIND, WEIGHT, chosen]))
    expect(plan.warnings.join()).toContain('`fee` is no longer worked out')
    expect(stopped).toBeUndefined()
    expect((await rows()).map((row) => row['fee'])).toEqual([null, null])
  })

  test('a change of values stops when a policy hides a record, before any is read', async () => {
    await client.unsafe(`ALTER TABLE jobs ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY`)
    await client.unsafe(`CREATE POLICY shown ON jobs USING (title <> 'a') WITH CHECK (true)`)
    await client.unsafe('ALTER TABLE jobs OWNER TO app_owner')
    await client.unsafe('SET ROLE app_owner')
    const { planStopped, stopped } = await edit(
      jobs([TITLE, { ...KIND, options: ['Email'] }, WEIGHT, FEE])
    )
    expect(planStopped).toContain('This edit copies the table')
    expect(stopped).toContain('This edit copies the table')
    expect((await rows()).map((row) => row['kind'])).toEqual(['Call', 'Email'])
  })
})
