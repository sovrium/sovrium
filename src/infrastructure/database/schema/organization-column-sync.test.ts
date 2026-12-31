/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The organisation column of an app's own tables, across starts: an app that
 * holds records declares `auth.organizations`, starts again, shares a table,
 * or gives a field the engine's name. Each start is the real schema
 * initializer against a real database.
 *
 * The SQLite half always runs. The PostgreSQL half runs with
 * RUN_PG_MIGRATION_TESTS=1 and a reachable Docker.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SQL } from 'bun'
import { Database } from 'bun:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { runMigrations } from '../drizzle/migrate'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '../drizzle/postgres-test-container'
import { initializeSchema } from './schema-initializer'
import type { App } from '@/domain/models/app'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

const text = (name: string) => ({ name, type: 'single-line-text' })

const CUSTOMERS = { name: 'customers', fields: [text('company')] }
/** View-backed: a lookup is computed in a view over `invoices_base`. */
const INVOICES = {
  name: 'invoices',
  fields: [
    text('label'),
    { name: 'customer', type: 'relationship', relatedTable: 'customers' },
    {
      name: 'customer_company',
      type: 'lookup',
      relationshipField: 'customer',
      relatedField: 'company',
    },
  ],
}
const PLANS = { name: 'plans', fields: [text('title')] }

const appOf = (organizations?: object, tables: readonly object[] = [CUSTOMERS, INVOICES, PLANS]) =>
  ({
    name: 'billing',
    ...(organizations === undefined ? {} : { auth: { organizations } }),
    tables,
  }) as unknown as App

const TENANT = { sharedTables: ['plans'] }

interface Engine {
  readonly rows: (statement: string) => Promise<readonly Record<string, unknown>[]>
  readonly columnsOf: (table: string) => Promise<readonly string[]>
  readonly indexes: () => Promise<readonly string[]>
}

const start = (app: App): Promise<string> =>
  Effect.runPromise(
    initializeSchema(app).pipe(
      Effect.match({ onFailure: (error) => error.message, onSuccess: () => 'started' })
    )
  )

const suite = (engine: () => Engine): void => {
  test('a populated app declaring organisations gains the column on each customer table, its records kept', async () => {
    const db = engine()
    expect(await start(appOf())).toBe('started')
    await db.rows(`INSERT INTO customers (company) VALUES ('Atelier Nord')`)
    await db.rows(`INSERT INTO invoices (label, customer) VALUES ('2026-001', 1)`)
    expect(await db.columnsOf('customers')).not.toContain('organization_id')

    expect(await start(appOf(TENANT))).toBe('started')
    expect(await db.columnsOf('customers')).toContain('organization_id')
    expect(await db.columnsOf('invoices_base')).toContain('organization_id')
    expect(await db.columnsOf('plans')).not.toContain('organization_id')
    expect(await db.rows('SELECT label, customer_company, organization_id FROM invoices')).toEqual([
      { label: '2026-001', customer_company: 'Atelier Nord', organization_id: null },
    ])
    const indexes = await db.indexes()
    expect(indexes).toContain('idx_customers_organization_id')
    expect(indexes).toContain('idx_invoices_base_organization_id')
    expect(indexes).not.toContain('idx_plans_organization_id')

    // The next start finds nothing left to do.
    expect(await start(appOf(TENANT))).toBe('started')
    expect(await db.rows('SELECT organization_id FROM customers')).toHaveLength(1)
  })

  test('a record filed through a view keeps the organisation it was filed for, whatever changes it', async () => {
    const db = engine()
    expect(await start(appOf(TENANT))).toBe('started')
    await db.rows(`INSERT INTO invoices (label, organization_id) VALUES ('A-1', 'org-a')`)
    await db.rows(`UPDATE invoices SET label = 'A-1 bis', organization_id = 'org-b'`)
    expect(await db.rows('SELECT label, organization_id FROM invoices_base')).toEqual([
      { label: 'A-1 bis', organization_id: 'org-a' },
    ])
  })

  test('a change of another field keeps the column and its values', async () => {
    const db = engine()
    expect(await start(appOf(TENANT))).toBe('started')
    await db.rows(`INSERT INTO customers (company, organization_id) VALUES ('Lune', 'org-a')`)
    const grown = {
      name: 'customers',
      fields: [{ ...text('company'), required: true }, text('city')],
    }
    expect(await start(appOf(TENANT, [grown, INVOICES, PLANS]))).toBe('started')
    expect(await db.rows('SELECT company, city, organization_id FROM customers')).toEqual([
      { company: 'Lune', city: null, organization_id: 'org-a' },
    ])
  })

  test('a table shared later says so before it loses whose its records are', async () => {
    const db = engine()
    expect(await start(appOf(TENANT))).toBe('started')
    await db.rows(`INSERT INTO customers (company, organization_id) VALUES ('Lune', 'org-a')`)
    const shared = { sharedTables: ['plans', 'customers'] }
    expect(await start(appOf(shared))).toContain('allowDestructive')
    expect(await db.rows('SELECT organization_id FROM customers')).toEqual([
      { organization_id: 'org-a' },
    ])
    const agreed = [{ ...CUSTOMERS, allowDestructive: true }, INVOICES, PLANS]
    expect(await start(appOf(shared, agreed))).toBe('started')
    expect(await db.columnsOf('customers')).not.toContain('organization_id')
  })

  test('a field the app itself named organization_id is never read as an organisation', async () => {
    const db = engine()
    const own = { name: 'customers', fields: [text('company'), text('organization_id')] }
    expect(await start(appOf(undefined, [own, INVOICES, PLANS]))).toBe('started')
    await db.rows(`INSERT INTO customers (company, organization_id) VALUES ('Lune', 'SIRET 552')`)
    expect(await start(appOf(TENANT))).toContain(`already has a column 'organization_id'`)
    expect(await db.rows('SELECT organization_id FROM customers')).toEqual([
      { organization_id: 'SIRET 552' },
    ])
  })
}

let priorUrl: string | undefined
beforeAll(() => {
  priorUrl = process.env.DATABASE_URL
})
afterEach(() => {
  if (priorUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = priorUrl
})

describe('the organisation column of an app’s tables on SQLite', () => {
  let dir: string
  let client: Database

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'sovrium-organization-sync-'))
    const path = join(dir, 'app.db')
    process.env.DATABASE_URL = `file:${path}`
    await Effect.runPromise(runMigrations({ dialect: 'sqlite', path }))
    client = new Database(path)
  })

  afterEach(() => {
    client.close()
    rmSync(dir, { recursive: true, force: true })
  })

  suite(() => ({
    rows: async (statement) => client.query(statement).all() as Record<string, unknown>[],
    columnsOf: async (table) =>
      (client.query(`SELECT name FROM pragma_table_info(?)`).all(table) as { name: string }[]).map(
        (column) => column.name
      ),
    indexes: async () =>
      (
        client.query(`SELECT name FROM sqlite_master WHERE type = 'index'`).all() as {
          name: string
        }[]
      ).map((index) => index.name),
  }))
})

const dockerReachable = postgresContainerGate(
  'organization-column-sync',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

describe.skipIf(!dockerReachable)(
  'the organisation column of an app’s tables on PostgreSQL',
  () => {
    let container: StartedPostgreSqlContainer
    let client: SQL
    let databases = 0

    beforeAll(async () => {
      container = await startPostgresTestContainer()
    }, 180_000)

    afterAll(async () => {
      await container?.stop()
    })

    beforeEach(async () => {
      databases += 1
      const admin = new SQL(container.getConnectionUri())
      await admin.unsafe(`CREATE DATABASE organisations_${databases}`)
      await admin.close()
      const url = container
        .getConnectionUri()
        .replace(/\/[^/?]+(\?|$)/, `/organisations_${databases}$1`)
      process.env.DATABASE_URL = url
      await Effect.runPromise(runMigrations({ dialect: 'postgres', databaseUrl: url }))
      client = new SQL(url)
    }, 60_000)

    afterEach(async () => {
      await client?.close()
    })

    suite(() => ({
      rows: async (statement) =>
        ((await client.unsafe(statement)) as Record<string, unknown>[]).map((row) => ({ ...row })),
      columnsOf: async (table) =>
        (
          (await client.unsafe(
            `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1`,
            [table]
          )) as { column_name: string }[]
        ).map((column) => column.column_name),
      indexes: async () =>
        (
          (await client.unsafe(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`)) as {
            indexname: string
          }[]
        ).map((index) => index.indexname),
    }))
  }
)
