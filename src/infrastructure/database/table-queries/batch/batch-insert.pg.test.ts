/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sql'
import { NO_ENCRYPTED_COLUMNS } from '@/domain/models/app/tables/write-only-field-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { generateInsertTrigger } from '@/infrastructure/database/lookup/lookup-view-triggers'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { insertBatchRows } from './batch-insert'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

/**
 * The statement contract of a batch insert on a real PostgreSQL: one multi-row
 * INSERT on a plain table (its `RETURNING` already carries what a `BEFORE`
 * trigger computed), one more read on a view-backed table (whose `INSTEAD OF`
 * trigger leaves the computed columns blank), however many rows — the rows
 * answered in the order given, a serial, a text and a view-backed key alike.
 */

const dockerReachable = postgresContainerGate(
  'batch-insert.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const SCHEMA = [
  // A plain table: a BEFORE trigger computes `doubled`, as a formula is on PostgreSQL.
  `CREATE TABLE notes (id SERIAL PRIMARY KEY, title TEXT NOT NULL, qty INTEGER, doubled INTEGER)`,
  `CREATE FUNCTION notes_doubled() RETURNS TRIGGER AS $$ BEGIN NEW.doubled := NEW.qty * 2; RETURN NEW; END; $$ LANGUAGE plpgsql`,
  `CREATE TRIGGER notes_doubled BEFORE INSERT ON notes FOR EACH ROW EXECUTE FUNCTION notes_doubled()`,
  // A text key: its random values carry no order of their own.
  `CREATE TABLE scopes (id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text, label TEXT NOT NULL)`,
  // A view-backed table: a lookup read through the view, written through the engine's trigger.
  `CREATE TABLE customers (id SERIAL PRIMARY KEY, name TEXT)`,
  `CREATE TABLE lines_base (id SERIAL PRIMARY KEY, item TEXT NOT NULL UNIQUE, customer INTEGER)`,
  `CREATE VIEW lines AS SELECT b.id, b.item, b.customer, (SELECT c.name FROM customers c WHERE c.id = b.customer) AS customer_name FROM lines_base b`,
  ...generateInsertTrigger('lines', 'lines_base', ['item', 'customer']),
  `INSERT INTO customers (name) VALUES ('Harbour Chandlery'), ('Lena Varga')`,
]

const encoding = { arrayColumnTypes: {}, encrypted: NO_ENCRYPTED_COLUMNS }

describe.skipIf(!dockerReachable)('insertBatchRows on PostgreSQL', () => {
  let container: StartedPostgreSqlContainer
  let client: SQL

  beforeAll(async () => {
    container = await startPostgresTestContainer()
    client = new SQL(container.getConnectionUri(), { max: 1 })
    for (const statement of SCHEMA) await client.unsafe(statement)
  }, 120_000)

  afterAll(async () => {
    await client?.close()
    await container?.stop()
  })

  /** Run `body` in one transaction, counting the statements it issues. */
  const inTransaction = async <A>(
    body: (on: {
      readonly tx: PortableTx
      readonly dialect: ReturnType<typeof beyondOrganizations>
    }) => Promise<A>
  ): Promise<{ readonly result: A; readonly statements: readonly string[] }> => {
    const statements: string[] = []
    const db = drizzle({ client, logger: { logQuery: (query) => void statements.push(query) } })
    const result = await db.transaction((tx) =>
      body({ tx: tx as unknown as PortableTx, dialect: beyondOrganizations(dialectOf('postgres')) })
    )
    return { result, statements }
  }

  test('a plain table: 100 rows in one INSERT, in order, with what the trigger computed', async () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ title: `note ${i}`, qty: i }))
    const { result, statements } = await inTransaction((on) =>
      insertBatchRows(on, 'notes', rows, encoding)
    )
    expect(statements).toHaveLength(1)
    expect(result.map((row) => row?.['title'])).toEqual(rows.map((row) => row.title))
    expect(result.map((row) => row?.['doubled'])).toEqual(rows.map((row) => row.qty * 2))
  })

  test('a text key: the rows come back in the order given', async () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ label: `scope ${i}` }))
    const { result, statements } = await inTransaction((on) =>
      insertBatchRows(on, 'scopes', rows, encoding)
    )
    expect(statements).toHaveLength(1)
    expect(result.map((row) => row?.['label'])).toEqual(rows.map((row) => row.label))
  })

  test('a view-backed table: one INSERT and one read, with ids and lookups, in order', async () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({
      item: `lantern ${i}`,
      customer: i < 50 ? 1 : 2,
    }))
    const { result, statements } = await inTransaction((on) =>
      insertBatchRows(on, 'lines', rows, encoding)
    )
    expect(statements).toHaveLength(2)
    expect(result.map((row) => row?.['item'])).toEqual(rows.map((row) => row.item))
    expect(result[0]?.['customer_name']).toBe('Harbour Chandlery')
    expect(result[99]?.['customer_name']).toBe('Lena Varga')
    expect(new Set(result.map((row) => row?.['id'])).size).toBe(100)
  })

  test('a row that cannot be written rolls the whole batch back', async () => {
    const before = await client.unsafe(`SELECT count(*)::int AS n FROM lines_base`)
    const rows = [{ item: 'twin' }, { item: 'other' }, { item: 'twin' }]
    await expect(
      inTransaction((on) => insertBatchRows(on, 'lines', rows, encoding))
    ).rejects.toThrow()
    expect(await client.unsafe(`SELECT count(*)::int AS n FROM lines_base`)).toEqual(before)
  })
})
