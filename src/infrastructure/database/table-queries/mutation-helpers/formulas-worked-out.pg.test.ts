/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle as drizzlePostgres } from 'drizzle-orm/bun-sql'
import { drizzle as drizzleSqlite } from 'drizzle-orm/bun-sqlite'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import {
  generateSqliteFormulaTriggers,
  generateVolatileFormulaTrigger,
  generateVolatileFormulaTriggerFunction,
} from '@/infrastructure/database/formula/formula-trigger-generators'
import { generateCreateTableSQL } from '@/infrastructure/database/table-operations/create-table-sql'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { workOutFormulas } from './formulas-worked-out'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

/**
 * A formula worked out on a row not stored yet is the value its own column
 * holds once the row is stored: each formula below is worked out, the same row
 * is inserted through the table's own DDL and triggers, and the two compared.
 */

const dockerReachable = postgresContainerGate(
  'formulas-worked-out.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const table = {
  id: 1,
  name: 'parcels',
  fields: [
    { id: 1, name: 'number', type: 'single-line-text' },
    { id: 2, name: 'weight', type: 'integer' },
    { id: 3, name: 'price', type: 'decimal', precision: 2 },
    { id: 4, name: 'fragile', type: 'checkbox' },
    { id: 5, name: 'sent_at', type: 'datetime' },
    { id: 6, name: 'order_num', type: 'integer' },
    // Generated columns.
    { id: 10, name: 'size', type: 'formula', formula: "IF(weight > 20, 'heavy', 'light')" },
    { id: 11, name: 'half', type: 'formula', formula: 'weight / 2', resultType: 'number' },
    { id: 12, name: 'rounded', type: 'formula', formula: 'price * 1', resultType: 'integer' },
    { id: 13, name: 'next', type: 'formula', formula: 'order_num + 1', resultType: 'integer' },
    { id: 14, name: 'loose', type: 'formula', formula: 'fragile', resultType: 'boolean' },
    // A chain, and a date read as text: computed by the trigger.
    { id: 15, name: 'total', type: 'formula', formula: 'price * weight', resultType: 'number' },
    { id: 16, name: 'taxed', type: 'formula', formula: 'total * 1.2', resultType: 'number' },
    { id: 17, name: 'label', type: 'formula', formula: "number || ' ' || CAST(sent_at AS TEXT)" },
  ],
} as unknown as Parameters<typeof generateCreateTableSQL>[0]

const FORMULAS = table.fields.filter((field) => field.type === 'formula').map(({ name }) => name)

const ROWS = [
  {
    ...{ number: "P-'01", weight: 5, price: '12.50', fragile: true, order_num: 3 },
    sent_at: '2026-03-29T01:30:00.000Z',
  },
  { number: 'P-02', weight: 31, price: '0.40', fragile: false, order_num: 9 },
  // Nothing but a name: every other value the formulas read is empty.
  { number: 'P-03' },
]

const ddlFor = (dialect: 'postgres' | 'sqlite'): readonly string[] => [
  generateCreateTableSQL(table, { dialect, tablePrimaryKeyTypes: new Map() }),
  ...(dialect === 'sqlite'
    ? generateSqliteFormulaTriggers('parcels', table.fields)
    : [
        generateVolatileFormulaTriggerFunction('parcels', table.fields) ?? '',
        generateVolatileFormulaTrigger('parcels', table.fields) ?? '',
      ]),
]

const literal = (value: unknown) =>
  typeof value === 'string' ? `'${value.replaceAll("'", "''")}'` : String(value)

const insertOf = (row: Readonly<Record<string, unknown>>): string => {
  const names = Object.keys(row).map((name) => `"${name}"`)
  return `INSERT INTO parcels (${names.join(', ')}) VALUES (${Object.values(row).map(literal).join(', ')})`
}

const STORED = `SELECT ${FORMULAS.map((name) => `"${name}"`).join(', ')} FROM parcels ORDER BY id`

const ask = { table, formulas: FORMULAS, rows: ROWS }

describe('workOutFormulas on SQLite', () => {
  test('answers what the stored rows hold', async () => {
    const client = new Database(':memory:')
    for (const statement of [...ddlFor('sqlite'), ...ROWS.map(insertOf)]) client.run(statement)
    const tx = drizzleSqlite({ client }) as unknown as PortableTx
    const worked = await workOutFormulas(
      { tx, dialect: beyondOrganizations(dialectOf('sqlite')) },
      ask
    )
    expect(worked).toEqual(client.query(STORED).all() as typeof worked)
    expect(worked[0]?.['size']).toBe('light')
    expect(worked[1]?.['size']).toBe('heavy')
  })
})

describe.skipIf(!dockerReachable)('workOutFormulas on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    client = new SQL(container.getConnectionUri(), { max: 1 })
    // Far from UTC, so a date read in the session's zone would show.
    await client.unsafe("SET TimeZone TO 'Asia/Tokyo'")
    for (const statement of [...ddlFor('postgres'), ...ROWS.map(insertOf)]) {
      await client.unsafe(statement)
    }
  }, 120_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  test('answers what the stored rows hold, and leaves the session its time zone', async () => {
    const [worked, zone] = await drizzlePostgres({ client }).transaction(async (tx) => {
      const on = {
        tx: tx as unknown as PortableTx,
        dialect: beyondOrganizations(dialectOf('postgres')),
      }
      const answer = await workOutFormulas(on, ask)
      const [setting] = (await tx.execute(
        `SELECT current_setting('TimeZone') AS zone`
      )) as readonly { readonly zone?: string }[]
      return [answer, setting?.zone] as const
    })
    const stored = await client.unsafe(STORED)
    expect(worked).toEqual([...stored])
    expect(worked[0]?.['label']).toContain('2026-03-29')
    expect(worked[0]?.['label']).toContain('01:30:00')
    expect(zone).toBe('Asia/Tokyo')
  })
})
