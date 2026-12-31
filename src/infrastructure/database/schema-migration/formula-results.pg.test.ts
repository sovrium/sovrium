/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What PostgreSQL's catalogue says of a column the engine made for a formula,
 * and of one made anew by hand: no fake of it would tell them apart.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { getExistingColumns, postgresTransactionLike } from '../sql/sql-execution'
import { readFormulaResults } from './formula-results'
import type { Table } from '@/domain/models/app/tables'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const dockerReachable = postgresContainerGate(
  'formula-results.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const CLIENT = { id: 1, name: 'client', type: 'single-line-text' }
const invoices = (label: object): Table =>
  ({ id: 1, name: 'invoices', fields: [CLIENT, { id: 2, name: 'label', ...label }] }) as never

describe.skipIf(!dockerReachable)('readFormulaResults on a PostgreSQL column made by hand', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    client = new SQL(container.getConnectionUri(), { max: 1 })
    await client.unsafe('CREATE ROLE app_owner')
    await client.unsafe('GRANT ALL ON SCHEMA public TO app_owner')
    await client.unsafe(
      `CREATE COLLATION no_case (provider = icu, locale = 'und-u-ks-level2', deterministic = false)`
    )
  }, 120_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  beforeEach(async () => {
    await client.unsafe('RESET ROLE')
    await client.unsafe('DROP TABLE IF EXISTS invoices')
  })

  /** Whether a stored field takes the place of the formula `value` without a question. */
  const givesWay = async (
    column: string,
    held: string,
    { value = 'client', resultType = 'string', then = [] as readonly string[] } = {}
  ): Promise<boolean> => {
    await client.unsafe(`CREATE TABLE invoices (client text, label ${column})`)
    await client.unsafe(`INSERT INTO invoices VALUES ('7', ${held})`)
    for (const sql of then) await client.unsafe(sql)
    const tx = postgresTransactionLike(client)
    const { workedOut } = await Effect.runPromise(
      readFormulaResults({
        ...{ tx, source: 'invoices', table: invoices({ type: 'single-line-text' }) },
        existingColumns: await Effect.runPromise(getExistingColumns(tx, 'invoices')),
        previousSchema: {
          tables: [invoices({ type: 'formula', formula: value, resultType })],
        },
      })
    )
    return workedOut.has('label')
  }

  test('the column made for the formula gives way when it holds the results', async () => {
    expect(await givesWay('text', `'7'`)).toBe(true)
  })

  test('so does one that holds the results of a number as texts', async () => {
    const number = { value: 'LENGTH(client)', resultType: 'number' }
    expect(await givesWay('text', `'1'`, number)).toBe(true)
  })

  test.each([
    ['another type', 'integer', '7'],
    ['a length', 'char(1)', `'7'`],
    ['a collation that ignores case', 'text COLLATE no_case', `'7'`],
  ])('a column of %s is asked about, whatever it holds', async (_, column, held) => {
    expect(await givesWay(column, held)).toBe(false)
  })

  test('a precision of its own is asked about', async () => {
    const number = { value: 'LENGTH(client)', resultType: 'number' }
    expect(await givesWay('numeric(10,0)', '1', number)).toBe(false)
  })

  test('a record a policy hides beside one it shows is asked about', async () => {
    const then = [
      `INSERT INTO invoices VALUES ('8', '8')`,
      'ALTER TABLE invoices ENABLE ROW LEVEL SECURITY',
      'ALTER TABLE invoices FORCE ROW LEVEL SECURITY',
      `CREATE POLICY hidden ON invoices USING (client <> '7')`,
      'ALTER TABLE invoices OWNER TO app_owner',
      'SET ROLE app_owner',
    ]
    expect(await givesWay('text', `'typed'`, { then })).toBe(false)
  })
})
