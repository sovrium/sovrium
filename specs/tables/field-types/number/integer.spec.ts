/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  test,
  expect,
  eachDialect,
  getColumnInfo,
  getColumnNullability,
  getIndexCountForColumn,
} from '@/specs/fixtures'
import { getLatestRunByName } from '@/specs/fixtures/automations'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * E2E Tests for Integer Field
 *
 * Source: src/domain/models/app/table/field-types/integer-field.ts
 *
 * Test Organization:
 * 1. @spec tests - One per spec in schema (5 tests) - Exhaustive acceptance criteria
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * The write-road criteria (006 to 013) run on both engines: a fraction is refused on either, never
 * stored and never rounded.
 *
 * The @regression is wrapped in `eachDialect`. integer
 * stores as INTEGER on both dialects → `getColumnInfo` normalizes to
 * `'integer'` (SQLite distinguishes integer affinity reliably, and integers do
 * NOT suffer the decimal-as-string return-type divergence). Nullability,
 * default-presence, and index use the cross-dialect helpers. The
 * `information_schema.check_constraints` / `table_constraints` catalog COUNTs
 * are PG-only sub-assertions; the +/- storage, CHECK-range rejection,
 * duplicate/NOT-NULL rejection, DEFAULT-application, and index presence are
 * portable.
 */

const DIALECTS = ['sqlite', 'postgres'] as const
type Dialect = (typeof DIALECTS)[number]
type ExecuteQuery = ServerFixtures['executeQuery']

/**
 * A stockroom: each product has a SKU, a quantity on hand that cannot go below
 * zero, and the shelf it sits on. A public restock form reports a count, and a
 * webhook from the counting scanner sets a product's quantity by SKU.
 */
const STOCKROOM = {
  name: 'stockroom',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 2,
      name: 'stock',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const, unique: true },
        { id: 2, name: 'quantity', type: 'integer' as const, min: 0 },
        { id: 3, name: 'shelf', type: 'single-line-text' as const },
      ],
      permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
    },
  ],
  forms: [
    {
      id: 1,
      name: 'restock',
      title: 'Report a count',
      submitTo: { table: 'stock' },
      fields: [
        { kind: 'table-field' as const, column: 'sku', label: 'SKU' },
        { kind: 'table-field' as const, column: 'quantity', label: 'Quantity' },
      ],
    },
  ],
  automations: [
    {
      name: 'count-stock',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'setCount',
          type: 'record' as const,
          operator: 'update' as const,
          props: {
            table: 'stock',
            filter: {
              conditions: [
                { field: 'sku', operator: 'equals' as const, value: '{{trigger.data.body.sku}}' },
              ],
            },
            data: { quantity: '{{trigger.data.body.quantity}}' },
          },
        },
      ],
    },
  ],
}

/** The stockroom's config file, for `sovrium seed`. */
const STOCKROOM_YAML = `name: stockroom
tables:
  - id: 2
    name: stock
    fields:
      - { id: 1, name: sku, type: single-line-text, unique: true }
      - { id: 2, name: quantity, type: integer, min: 0 }
      - { id: 3, name: shelf, type: single-line-text }
`

/** The stored quantity of a SKU, or `undefined` when no such row exists. */
const quantityOf = async (executeQuery: ExecuteQuery, sku: string): Promise<unknown> => {
  const result = await executeQuery(`SELECT quantity FROM stock WHERE sku = '${sku}'`)
  return result.rows[0] === undefined ? undefined : Number(result.rows[0].quantity)
}

/** How many rows hold a SKU. */
const rowsOf = async (executeQuery: ExecuteQuery, sku: string): Promise<number> =>
  Number((await executeQuery(`SELECT COUNT(*) AS n FROM stock WHERE sku = '${sku}'`)).rows[0]?.n)

/** A product created through the records API, so the id sequence advances; its id. */
const stockedProduct = async (
  request: APIRequestContext,
  sku: string,
  quantity: number
): Promise<string> => {
  const created = await request.post('/api/tables/stock/records', {
    data: { fields: { sku, quantity, shelf: 'A1' } },
  })
  expect(created.status(), await created.text()).toBe(201)
  return String(((await created.json()) as { id: string | number }).id)
}

/**
 * A media library: each file's path and its size in bytes, which passes
 * 2,147,483,647 for anything above 2 GiB.
 */
const MEDIA_LIBRARY = {
  name: 'media-library',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 7,
      name: 'files',
      fields: [
        { id: 1, name: 'path', type: 'single-line-text' as const, unique: true },
        { id: 2, name: 'size_bytes', type: 'integer' as const },
      ],
      permissions: { read: 'all' as const, create: 'all' as const, update: 'all' as const },
    },
  ],
}

/**
 * The media library with its sizes declared as a byte count over `bigint`: the
 * route an app takes to hold whole numbers past 2,147,483,647 on PostgreSQL.
 */
const MEDIA_LIBRARY_64_BIT = {
  ...MEDIA_LIBRARY,
  postgres: {
    types: [{ name: 'byte_count', kind: 'domain' as const, base: 'bigint' }],
    columns: { 'files.size_bytes': 'byte_count' },
  },
}

interface RecordBody {
  readonly id: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

/** The size of every file a list read returned, keyed by path. */
const sizesByPath = async (response: APIResponse): Promise<Record<string, unknown>> => {
  const body = (await response.json()) as { readonly records: readonly RecordBody[] }
  return Object.fromEntries(
    body.records.map((r) => [String(r.fields['path']), r.fields['size_bytes']])
  )
}

/** The paths a list read returned, in order. */
const pathsOf = async (response: APIResponse): Promise<readonly string[]> =>
  ((await response.json()) as { readonly records: readonly RecordBody[] }).records.map((r) =>
    String(r.fields['path'])
  )

/** How many rows hold a path. */
const filesAt = async (executeQuery: ExecuteQuery, path: string): Promise<number> =>
  Number((await executeQuery(`SELECT COUNT(*) AS n FROM files WHERE path = '${path}'`)).rows[0]?.n)

type IntegerFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'createAuthenticatedAdmin' | 'executeQuery'
> & { readonly request: APIRequestContext }

/**
 * The route to whole numbers past 2,147,483,647 on PostgreSQL (036): the app
 * declares a type over `bigint` for the field in `postgres.columns`; the
 * existing column is converted keeping its values, and the field then stores,
 * reads, filters and sorts values past 32 bits as JSON numbers.
 */
const expectDeclaredBigintRoute = async ({
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  executeQuery,
}: IntegerFixtures): Promise<void> => {
  // GIVEN: a media library on PostgreSQL holding a note in a plain integer column
  await startServerWithSchema(MEDIA_LIBRARY, { databaseEngine: 'postgres', freshDatabase: true })
  await executeQuery("INSERT INTO files (path, size_bytes) VALUES ('notes/readme.txt', 2048)")

  // WHEN: the app declares a byte count over bigint for the sizes, and starts again
  await startServerWithSchema(MEDIA_LIBRARY_64_BIT, { databaseEngine: 'postgres' })
  await createAuthenticatedAdmin()

  // THEN: the column is that 64-bit type, and the note keeps its size
  const column = await executeQuery(
    "SELECT data_type, domain_name FROM information_schema.columns WHERE table_name='files' AND column_name='size_bytes'"
  )
  expect(column.data_type).toBe('bigint')
  expect(column.domain_name).toBe('byte_count')

  // AND: a five-gigabyte backup and the largest exact JSON number are stored
  for (const [path, size] of [
    ['backups/2026-11.tar', 5_368_709_120],
    ['archives/limit.bin', 9_007_199_254_740_991],
  ] as const) {
    const created = await request.post('/api/tables/files/records', {
      data: { fields: { path, size_bytes: size } },
    })
    expect(created.status(), `${path}: ${await created.text()}`).toBe(201)
  }

  // AND: they read back as those JSON numbers
  const list = await request.get('/api/tables/files/records')
  expect(await sizesByPath(list)).toEqual({
    'notes/readme.txt': 2048,
    'backups/2026-11.tar': 5_368_709_120,
    'archives/limit.bin': 9_007_199_254_740_991,
  })

  // AND: the files past 2 GiB are filtered and sorted as numbers
  const large = await request.get('/api/tables/files/records', {
    params: {
      filter: JSON.stringify({
        and: [{ field: 'size_bytes', operator: 'greaterThan', value: 2_147_483_647 }],
      }),
      sort: 'size_bytes:asc',
    },
  })
  expect(large.status(), await large.text()).toBe(200)
  expect(await pathsOf(large)).toEqual(['backups/2026-11.tar', 'archives/limit.bin'])
}

/** A refusal naming the quantity and saying it must be a whole number. */
const expectWholeNumberRefusal = async (response: APIResponse, dialect: Dialect) => {
  const text = await response.text()
  expect(response.status(), `${dialect}: ${text}`).toBe(400)
  expect(text, dialect).toContain('quantity')
  expect(text, dialect).toMatch(/whole number/i)
}

const expectCreateRefusesFraction = async (
  request: APIRequestContext,
  executeQuery: ExecuteQuery,
  dialect: Dialect
) => {
  // WHEN: a stock clerk records two and a half mugs
  const fraction = await request.post('/api/tables/stock/records', {
    data: { fields: { sku: 'MUG-07', quantity: 2.5 } },
  })
  // THEN: the create is refused, naming the field, and no mug is stored
  await expectWholeNumberRefusal(fraction, dialect)
  expect(await rowsOf(executeQuery, 'MUG-07'), dialect).toBe(0)

  // AND (control): a whole number, even written as text, is stored as that number
  const whole = await request.post('/api/tables/stock/records', {
    data: { fields: { sku: 'MUG-08', quantity: '7' } },
  })
  expect(whole.status(), `${dialect}: ${await whole.text()}`).toBe(201)
  expect(await quantityOf(executeQuery, 'MUG-08'), dialect).toBe(7)
}

const expectUpdateRefusesFraction = async (
  request: APIRequestContext,
  executeQuery: ExecuteQuery,
  dialect: Dialect
) => {
  // GIVEN: a kettle counted at four
  const kettle = await stockedProduct(request, 'KET-12', 4)

  // WHEN: the count is corrected to two and a half
  const fraction = await request.patch(`/api/tables/stock/records/${kettle}`, {
    data: { fields: { quantity: 2.5 } },
  })
  // THEN: the update is refused and the kettle keeps its count
  await expectWholeNumberRefusal(fraction, dialect)
  expect(await quantityOf(executeQuery, 'KET-12'), dialect).toBe(4)

  // AND: on SQLite, a row an earlier version left holding a fraction is still
  // editable through its other fields, and keeps the value it holds
  if (dialect === 'sqlite') {
    await executeQuery("INSERT INTO stock (sku, quantity, shelf) VALUES ('OLD-01', 1.5, 'A1')")
    const legacy = await executeQuery("SELECT id FROM stock WHERE sku = 'OLD-01'")
    const moved = await request.patch(`/api/tables/stock/records/${legacy.rows[0].id}`, {
      data: { fields: { shelf: 'B2' } },
    })
    expect(moved.status(), await moved.text()).toBe(200)
    const after = await executeQuery("SELECT quantity, shelf FROM stock WHERE sku = 'OLD-01'")
    expect(after.rows[0].shelf).toBe('B2')
    expect(Number(after.rows[0].quantity)).toBe(1.5)
  }
}

const expectBatchRefusesFraction = async (
  request: APIRequestContext,
  executeQuery: ExecuteQuery,
  dialect: Dialect
) => {
  // WHEN: a delivery of cups and plates is recorded in one batch, one count a fraction
  const created = await request.post('/api/tables/stock/records/batch', {
    data: {
      records: [
        { fields: { sku: 'CUP-01', quantity: 12 } },
        { fields: { sku: 'PLT-02', quantity: 6.5 } },
      ],
    },
  })
  // THEN: the whole batch is refused and neither product is written
  await expectWholeNumberRefusal(created, dialect)
  expect(await rowsOf(executeQuery, 'CUP-01'), dialect).toBe(0)
  expect(await rowsOf(executeQuery, 'PLT-02'), dialect).toBe(0)

  // WHEN: a batch update sets a counted teapot to a fraction
  const teapot = await stockedProduct(request, 'TEA-05', 9)
  const updated = await request.patch('/api/tables/stock/records/batch', {
    data: { records: [{ id: teapot, fields: { quantity: 8.5 } }] },
  })
  // THEN: it is refused and the teapot keeps its count
  await expectWholeNumberRefusal(updated, dialect)
  expect(await quantityOf(executeQuery, 'TEA-05'), dialect).toBe(9)
}

const expectUpsertRefusesFraction = async (
  request: APIRequestContext,
  executeQuery: ExecuteQuery,
  dialect: Dialect
) => {
  // GIVEN: a bowl counted at three
  await stockedProduct(request, 'BWL-03', 3)

  // WHEN: the supplier sync sends a fraction for the bowl, matched by SKU
  const matched = await request.post('/api/tables/stock/records/upsert', {
    data: { records: [{ fields: { sku: 'BWL-03', quantity: 2.5 } }], fieldsToMergeOn: ['sku'] },
  })
  // THEN: the update branch is refused and the bowl keeps its count
  await expectWholeNumberRefusal(matched, dialect)
  expect(await quantityOf(executeQuery, 'BWL-03'), dialect).toBe(3)

  // WHEN: the same sync sends a fraction for a product it has never seen
  const inserted = await request.post('/api/tables/stock/records/upsert', {
    data: { records: [{ fields: { sku: 'JUG-11', quantity: 0.5 } }], fieldsToMergeOn: ['sku'] },
  })
  // THEN: the insert branch is refused too
  await expectWholeNumberRefusal(inserted, dialect)
  expect(await rowsOf(executeQuery, 'JUG-11'), dialect).toBe(0)
}

const expectImportRefusesFraction = async (
  request: APIRequestContext,
  executeQuery: ExecuteQuery,
  dialect: Dialect
) => {
  // WHEN: a spreadsheet of counts is imported with a fraction for the jars
  const imported = await request.post('/api/tables/stock/records/import', {
    data: { records: [{ fields: { sku: 'JAR-09', quantity: 2.5 } }], strategy: 'create' },
  })
  // THEN: the row is refused, naming the field, and no jar is written
  await expectWholeNumberRefusal(imported, dialect)
  expect(await rowsOf(executeQuery, 'JAR-09'), dialect).toBe(0)
}

const expectFormRefusesFraction = async (
  request: APIRequestContext,
  executeQuery: ExecuteQuery,
  dialect: Dialect
) => {
  // WHEN: a shop assistant reports two and a half tins through the restock form
  const fraction = await request.post('/api/forms/restock/submissions', {
    data: { sku: 'TIN-04', quantity: '2.5' },
  })
  // THEN: the answer is refused with the form's own sentence, and nothing is stored
  const text = await fraction.text()
  expect(fraction.status(), `${dialect}: ${text}`).toBe(400)
  expect(text, dialect).toContain('Quantity must be a whole number')
  expect(await rowsOf(executeQuery, 'TIN-04'), dialect).toBe(0)

  // AND (control): a whole count is stored
  const whole = await request.post('/api/forms/restock/submissions', {
    data: { sku: 'TIN-05', quantity: '3' },
  })
  expect(whole.status(), `${dialect}: ${await whole.text()}`).toBe(201)
  expect(await quantityOf(executeQuery, 'TIN-05'), dialect).toBe(3)
}

const expectAutomationRefusesFraction = async (
  request: APIRequestContext,
  executeQuery: ExecuteQuery,
  dialect: Dialect
) => {
  // GIVEN: a vase counted at five
  await stockedProduct(request, 'VAS-06', 5)

  // WHEN: the counting scanner reports four and a half vases
  await request.post('/api/automations/count-stock/webhook', {
    data: { sku: 'VAS-06', quantity: 4.5 },
  })

  // THEN: the run fails naming the field, and the vase keeps its count
  await expect
    .poll(async () => (await getLatestRunByName(executeQuery, 'count-stock', dialect)).status)
    .toBe('failed')
  const run = await getLatestRunByName(executeQuery, 'count-stock', dialect)
  expect(String(run.error), dialect).toContain('quantity')
  expect(String(run.error), dialect).toMatch(/whole number/i)
  expect(await quantityOf(executeQuery, 'VAS-06'), dialect).toBe(5)
}

/**
 * A seed of the stockroom with one fraction among whole counts: the run is
 * refused before anything is written, and the message points at the value.
 */
const expectSeedRefusesFraction = async () => {
  // GIVEN: a stockroom and a seed file whose second product holds two and a half
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-integer-seed-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, STOCKROOM_YAML, 'utf-8')
  await mkdir(join(dir, 'seed'), { recursive: true })
  await writeFile(
    join(dir, 'seed', 'stock.yaml'),
    `records:
  - { key: kettle, fields: { sku: KET-12, quantity: 4 } }
  - { key: mugs, fields: { sku: MUG-07, quantity: 2.5 } }
`,
    'utf-8'
  )
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const dbPath = join(dataDir, 'database.db')

  // WHEN: the operator seeds it
  const { stderr, exitCode } = await captureCliCommand('seed', [configPath], {
    env: {
      DATABASE_URL: `file:${dbPath}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
    },
  })

  // THEN: the run is refused, naming the file, the row, the field and the value
  expect(exitCode).toBe(1)
  expect(stderr).toContain('stock.yaml')
  expect(stderr).toContain('mugs')
  expect(stderr).toContain('quantity')
  expect(stderr).toContain('2.5')

  // AND: nothing is written, not even the kettle before it (a table that was
  // never created holds nothing either)
  const db = new SqliteTestManager(dbPath)
  const stored = await db
    .executeQuery('SELECT COUNT(*) AS n FROM stock')
    .then((result) => Number(result.rows[0]?.n ?? 0))
    .catch((error: unknown) => {
      if (String(error).includes('no such table')) return 0
      throw error
    })
  expect(stored).toBe(0)
}

test.describe('US-TABLES-FIELD-TYPES-NUMBER-INTEGER: Integer Field', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per spec)
  // ============================================================================

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-001: should create PostgreSQL INTEGER column when table configuration has integer field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table configuration with integer field 'quantity'
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'quantity', type: 'integer' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: field migration creates column
      // THEN: PostgreSQL INTEGER column is created (32-bit signed integer)
      const columnInfo = await executeQuery(
        "SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='products' AND column_name='quantity'"
      )
      // THEN: assertion
      expect(columnInfo.column_name).toBe('quantity')
      expect(columnInfo.data_type).toBe('integer')
      expect(columnInfo.is_nullable).toBe('YES')

      const positiveInsert = await executeQuery(
        'INSERT INTO products (quantity) VALUES (42) RETURNING quantity'
      )
      // THEN: assertion
      expect(positiveInsert.quantity).toBe(42)

      const negativeInsert = await executeQuery(
        'INSERT INTO products (quantity) VALUES (-10) RETURNING quantity'
      )
      // THEN: assertion
      expect(negativeInsert.quantity).toBe(-10)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-002: should reject values outside min/max range when CHECK constraint enforces range validation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'inventory' with integer field 'stock' (min=0, max=1000)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'inventory',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'stock', type: 'integer', min: 0, max: 1000 },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: CHECK constraint enforces range validation
      // THEN: PostgreSQL rejects values outside min/max range
      const checkConstraint = await executeQuery(
        "SELECT COUNT(*) as count FROM information_schema.check_constraints WHERE constraint_name LIKE '%stock%'"
      )
      // THEN: assertion
      expect(checkConstraint.count).toBe('1')

      const validInsert = await executeQuery(
        'INSERT INTO inventory (stock) VALUES (500) RETURNING stock'
      )
      // THEN: assertion
      expect(validInsert.stock).toBe(500)

      // THEN: assertion
      await expect(executeQuery('INSERT INTO inventory (stock) VALUES (-1)')).rejects.toThrow(
        /violates check constraint/
      )

      // THEN: assertion
      await expect(executeQuery('INSERT INTO inventory (stock) VALUES (1001)')).rejects.toThrow(
        /violates check constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-003: should enforce NOT NULL and UNIQUE constraints when integer field is required and unique',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'orders' with integer field 'order_number' (required, unique)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'orders',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              {
                id: 2,
                name: 'order_number',
                type: 'integer',
                unique: true,
                required: true,
              },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // GIVEN: table configuration
      await executeQuery(['INSERT INTO orders (order_number) VALUES (1001)'])

      // WHEN: constraints are applied
      // THEN: PostgreSQL enforces NOT NULL and UNIQUE constraints
      const notNullCheck = await executeQuery(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name='orders' AND column_name='order_number'"
      )
      // THEN: assertion
      expect(notNullCheck.is_nullable).toBe('NO')

      const uniqueConstraint = await executeQuery(
        "SELECT COUNT(*) as count FROM pg_indexes WHERE tablename='orders' AND indexdef LIKE 'CREATE UNIQUE INDEX % WHERE (deleted_at IS NULL)' AND indexname LIKE '%order_number%'"
      )
      // THEN: assertion
      expect(uniqueConstraint.count).toBe('1')

      // THEN: assertion
      await expect(executeQuery('INSERT INTO orders (order_number) VALUES (1001)')).rejects.toThrow(
        /duplicate key value violates unique constraint/
      )

      // THEN: assertion
      await expect(executeQuery('INSERT INTO orders (order_number) VALUES (NULL)')).rejects.toThrow(
        /violates not-null constraint/
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-004: should apply DEFAULT value when row inserted without providing value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: table 'settings' with integer field 'timeout' and default value 30
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'settings',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'timeout', type: 'integer', default: 30 },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
          },
        ],
      })

      // WHEN: row inserted without providing timeout value
      // THEN: PostgreSQL applies DEFAULT value 30
      const defaultCheck = await executeQuery(
        "SELECT column_default FROM information_schema.columns WHERE table_name='settings' AND column_name='timeout'"
      )
      // THEN: assertion
      expect(defaultCheck.column_default).toBe('30')

      const defaultInsert = await executeQuery(
        'INSERT INTO settings (id) VALUES (DEFAULT) RETURNING timeout'
      )
      // THEN: assertion
      expect(defaultInsert.timeout).toBe(30)

      const explicitInsert = await executeQuery(
        'INSERT INTO settings (timeout) VALUES (60) RETURNING timeout'
      )
      // THEN: assertion
      expect(explicitInsert.timeout).toBe(60)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-005: should index an integer field a view sorts on, for fast numerical queries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a leaderboard whose "Top scores" view lists players by score, highest first
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'leaderboard',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'score', type: 'integer', required: true },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            permissions: { read: 'all' },
            views: [
              {
                id: 'top_scores',
                name: 'Top scores',
                sorts: [{ field: 'score', direction: 'desc' }],
              },
            ],
          },
        ],
      })

      // WHEN: the app has started
      // THEN: the engine has built a btree index over the score, which the view sorts by
      const indexExists = await executeQuery(
        "SELECT indexname, tablename FROM pg_indexes WHERE indexname = 'sovrium_leaderboard_score'"
      )
      // THEN: assertion
      expect(indexExists.rows[0]).toEqual({
        indexname: 'sovrium_leaderboard_score',
        tablename: 'leaderboard',
      })

      const indexDef = await executeQuery(
        "SELECT indexdef FROM pg_indexes WHERE indexname = 'sovrium_leaderboard_score'"
      )
      // THEN: assertion
      expect(indexDef.rows[0].indexdef).toBe(
        'CREATE INDEX sovrium_leaderboard_score ON public.leaderboard USING btree (score)'
      )
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-006: should refuse a fraction for an integer field on create with 400 naming the field, storing nothing, on SQLite and PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: a stockroom whose quantity is a whole number of at least zero, on this engine
        await startServerWithSchema(STOCKROOM, { databaseEngine: dialect })
        await createAuthenticatedAdmin()

        // WHEN: the value is written through this road
        // THEN: it is judged as expectCreateRefusesFraction asserts
        await expectCreateRefusesFraction(request, executeQuery, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-007: should refuse a fraction on update and keep the stored count, while a row already holding a fraction stays editable through its other fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: a stockroom with a counted kettle, on this engine
        await startServerWithSchema(STOCKROOM, { databaseEngine: dialect })
        await createAuthenticatedAdmin()

        // WHEN: the value is written through this road
        // THEN: it is judged as expectUpdateRefusesFraction asserts
        await expectUpdateRefusesFraction(request, executeQuery, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-008: should refuse a whole batch create or batch update carrying a fraction for an integer field, writing no record',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: a stockroom receiving deliveries in batches, on this engine
        await startServerWithSchema(STOCKROOM, { databaseEngine: dialect })
        await createAuthenticatedAdmin()

        // WHEN: the value is written through this road
        // THEN: it is judged as expectBatchRefusesFraction asserts
        await expectBatchRefusesFraction(request, executeQuery, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-009: should refuse an upsert carrying a fraction for an integer field, on the update of a matched record as on an insert',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: a stockroom synchronised from a supplier by SKU, on this engine
        await startServerWithSchema(STOCKROOM, { databaseEngine: dialect })
        await createAuthenticatedAdmin()

        // WHEN: the value is written through this road
        // THEN: it is judged as expectUpsertRefusesFraction asserts
        await expectUpsertRefusesFraction(request, executeQuery, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-010: should refuse an import row carrying a fraction for an integer field and not write it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: a stockroom filled from a spreadsheet, on this engine
        await startServerWithSchema(STOCKROOM, { databaseEngine: dialect })
        await createAuthenticatedAdmin()

        // WHEN: the value is written through this road
        // THEN: it is judged as expectImportRefusesFraction asserts
        await expectImportRefusesFraction(request, executeQuery, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-011: should refuse a hosted form answer holding a fraction for an integer field with 400 saying it must be a whole number, storing nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: a stockroom with a public restock form, on this engine
        await startServerWithSchema(STOCKROOM, { databaseEngine: dialect })
        await createAuthenticatedAdmin()

        // WHEN: the value is written through this road
        // THEN: it is judged as expectFormRefusesFraction asserts
        await expectFormRefusesFraction(request, executeQuery, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-012: should fail an automation record step writing a fraction to an integer field with the field named, leaving the record unchanged',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      for (const dialect of DIALECTS) {
        // GIVEN: a stockroom whose scanner webhook sets counts, on this engine
        await startServerWithSchema(STOCKROOM, { databaseEngine: dialect })
        await createAuthenticatedAdmin()

        // WHEN: the value is written through this road
        // THEN: it is judged as expectAutomationRefusesFraction asserts
        await expectAutomationRefusesFraction(request, executeQuery, dialect)
      }
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-013: should refuse a seed file holding a fraction for an integer field before anything is written, naming the file, the row, the field and the value',
    { tag: ['@spec', '@domain:tables'] },
    async () => {
      // GIVEN: an app and its seed files on disk
      // WHEN: the operator seeds it
      // THEN: as expectSeedRefusesFraction (SQLite)
      await expectSeedRefusesFraction()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-035: should refuse on PostgreSQL a value past 2147483647 in an integer field with 400 naming the field and its range, storing nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a media library on PostgreSQL whose sizes are a plain integer field
      await startServerWithSchema(MEDIA_LIBRARY)
      await createAuthenticatedAdmin()

      // WHEN: an archivist records a five-gigabyte backup
      const created = await request.post('/api/tables/files/records', {
        data: { fields: { path: 'backups/2026-11.tar', size_bytes: 5_368_709_120 } },
      })

      // THEN: it is refused with 400 naming the field and the range it takes
      const text = await created.text()
      expect(created.status(), text).toBe(400)
      expect(text).toContain('size_bytes')
      expect(text).toMatch(/2[,. \u202f\u00a0]?147[,. \u202f\u00a0]?483[,. \u202f\u00a0]?647/)

      // AND: nothing is stored
      expect(await filesAt(executeQuery, 'backups/2026-11.tar')).toBe(0)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-INTEGER-036: should hold whole numbers past 2147483647 in an integer field the app declares over bigint on PostgreSQL, converting an existing column and keeping its values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a media library on PostgreSQL whose sizes are a plain integer column
      // WHEN: the app declares a byte count over bigint for them, and starts again
      // THEN: as expectDeclaredBigintRoute asserts
      await expectDeclaredBigintRoute({
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        executeQuery,
      })
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 5 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  eachDialect('APP-TABLES-FIELD-TYPES-INTEGER-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-INTEGER-REGRESSION: user can complete full integer-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
        // Setup: Start server with integer fields demonstrating all configurations
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'data',
                fields: [
                  { id: 1, name: 'id', type: 'integer', required: true },
                  { id: 2, name: 'quantity', type: 'integer' },
                  { id: 3, name: 'stock', type: 'integer', min: 0, max: 1000 },
                  { id: 4, name: 'order_number', type: 'integer', unique: true, required: true },
                  { id: 5, name: 'timeout', type: 'integer', default: 30 },
                  { id: 6, name: 'score', type: 'integer' },
                ],
                primaryKey: { type: 'composite', fields: ['id'] },
                permissions: { read: 'all' },
                views: [
                  {
                    id: 'by_score',
                    name: 'By score',
                    sorts: [{ field: 'score', direction: 'desc' }],
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-001: Creates INTEGER column', async () => {
          // integer stores as INTEGER on both dialects — normalized to
          // 'integer'; column is nullable. (Integers are NOT subject to the
          // decimal-as-string return divergence.)
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'quantity')
          expect(info.normalizedType).toBe('integer')
          expect(info.nullable).toBe(true)

          // WHEN: inserting positive value
          const positiveInsert = await executeQuery(
            'INSERT INTO data (id, quantity, order_number) VALUES (1, 42, 1001) RETURNING quantity'
          )
          // THEN: positive value is stored correctly
          expect(Number(positiveInsert.quantity)).toBe(42)

          // WHEN: inserting negative value
          const negativeInsert = await executeQuery(
            'INSERT INTO data (id, quantity, order_number) VALUES (2, -10, 1002) RETURNING quantity'
          )
          // THEN: negative value is stored correctly
          expect(Number(negativeInsert.quantity)).toBe(-10)
        })

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-002: Enforces range via CHECK constraint', async () => {
          // PG-only: catalog COUNT of the CHECK constraint
          // (information_schema.check_constraints has no SQLite analog).
          if (dialect === 'postgres') {
            const checkConstraint = await executeQuery(
              "SELECT COUNT(*) as count FROM information_schema.check_constraints WHERE constraint_name LIKE '%stock%'"
            )
            expect(Number(checkConstraint.count)).toBe(1)
          }

          // WHEN: inserting valid stock within range
          const validInsert = await executeQuery(
            'INSERT INTO data (id, stock, order_number) VALUES (3, 500, 1003) RETURNING stock'
          )
          // THEN: value is stored correctly
          expect(Number(validInsert.stock)).toBe(500)

          // WHEN/THEN: CHECK constraint rejects out-of-range (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, stock, order_number) VALUES (4, -1, 1004)')
          ).rejects.toThrow(/check constraint/i)
          await expect(
            executeQuery('INSERT INTO data (id, stock, order_number) VALUES (5, 1001, 1005)')
          ).rejects.toThrow(/check constraint/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-003: Enforces NOT NULL and UNIQUE constraints', async () => {
          // WHEN: querying NOT NULL constraint via cross-dialect helper
          const orderNullable = await getColumnNullability(
            executeQuery,
            dialect,
            'data',
            'order_number'
          )
          // THEN: column has NOT NULL constraint
          expect(orderNullable).toBe(false)

          // The UNIQUE declaration itself, on BOTH engines — a UNIQUE constraint
          // is backed by an index on either, so the index count is a portable
          // proxy for `information_schema.table_constraints`, which SQLite has
          // no analog for.
          expect(await getIndexCountForColumn(executeQuery, dialect, 'data', 'order_number')).toBe(
            1
          )

          // WHEN/THEN: duplicate order_number rejected (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, order_number) VALUES (6, 1001)')
          ).rejects.toThrow(/duplicate key|unique constraint/i)

          // WHEN/THEN: NULL for required order_number rejected (broadened regex).
          await expect(
            executeQuery('INSERT INTO data (id, order_number) VALUES (7, NULL)')
          ).rejects.toThrow(/not.null|null value/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-004: Applies DEFAULT value', async () => {
          // A column DEFAULT is declared on both dialects.
          const info = await getColumnInfo(executeQuery, dialect, 'data', 'timeout')
          expect(info.hasDefault).toBe(true)
          // PG-only: PG renders the integer default literal as `30` in
          // column_default; SQLite stores `30` in dflt_value (already covered
          // by hasDefault above).
          if (dialect === 'postgres') {
            const defaultCheck = await executeQuery(
              "SELECT column_default FROM information_schema.columns WHERE table_name='data' AND column_name='timeout'"
            )
            expect(defaultCheck.column_default).toBe('30')
          }

          // WHEN: inserting row without providing timeout value
          const defaultInsert = await executeQuery(
            'INSERT INTO data (id, order_number) VALUES (8, 1006) RETURNING timeout'
          )
          // THEN: DEFAULT value is applied
          expect(Number(defaultInsert.timeout)).toBe(30)

          // WHEN: inserting with explicit value
          const explicitInsert = await executeQuery(
            'INSERT INTO data (id, order_number, timeout) VALUES (9, 1007, 60) RETURNING timeout'
          )
          // THEN: explicit value overrides default
          expect(Number(explicitInsert.timeout)).toBe(60)
        })

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-005: The field a view sorts on is indexed', async () => {
          // WHEN: checking for an index on the field the view sorts on, via
          // the cross-dialect catalog helper.
          const indexCount = await getIndexCountForColumn(executeQuery, dialect, 'data', 'score')
          // THEN: at least one index covers the column
          expect(indexCount).toBeGreaterThan(0)
        })

        // ── Story 2: a whole number on every write road ──
        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-REGRESSION-2: a stockroom whose counts are whole numbers boots', async () => {
          await startServerWithSchema(STOCKROOM, { databaseEngine: dialect, freshDatabase: true })
          await createAuthenticatedAdmin()
        })

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-006: create refuses a fraction', async () => {
          await expectCreateRefusesFraction(request, executeQuery, dialect)
        })

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-007: update refuses a fraction', async () => {
          await expectUpdateRefusesFraction(request, executeQuery, dialect)
        })

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-008: batch create and update refuse a fraction', async () => {
          await expectBatchRefusesFraction(request, executeQuery, dialect)
        })

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-009: upsert refuses a fraction', async () => {
          await expectUpsertRefusesFraction(request, executeQuery, dialect)
        })

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-010: import refuses a fraction', async () => {
          await expectImportRefusesFraction(request, executeQuery, dialect)
        })

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-011: the hosted form refuses a fraction', async () => {
          await expectFormRefusesFraction(request, executeQuery, dialect)
        })

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-012: an automation step refuses a fraction', async () => {
          await expectAutomationRefusesFraction(request, executeQuery, dialect)
        })

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-013: a seed refuses a fraction before writing', async () => {
          // The seed writes to its own SQLite file, so it runs once, on the SQLite pass
          if (dialect === 'sqlite') await expectSeedRefusesFraction()
        })

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-035: a value past a plain 32-bit column is refused with 400 naming the field and its range', async () => {
          // The 32-bit column is PostgreSQL's alone: SQLite's integers hold 64 bits
          if (dialect === 'postgres') {
            await startServerWithSchema(MEDIA_LIBRARY, {
              databaseEngine: 'postgres',
              freshDatabase: true,
            })
            await createAuthenticatedAdmin()
            const created = await request.post('/api/tables/files/records', {
              data: { fields: { path: 'backups/2026-11.tar', size_bytes: 5_368_709_120 } },
            })
            const text = await created.text()
            expect(created.status(), text).toBe(400)
            expect(text).toContain('size_bytes')
            expect(text).toMatch(/2[,. \u202f\u00a0]?147[,. \u202f\u00a0]?483[,. \u202f\u00a0]?647/)
            expect(await filesAt(executeQuery, 'backups/2026-11.tar')).toBe(0)
          }
        })

        await test.step('APP-TABLES-FIELD-TYPES-INTEGER-036: a field declared over bigint holds numbers past 32 bits', async () => {
          // `postgres.columns` is PostgreSQL's alone
          if (dialect === 'postgres') {
            await expectDeclaredBigintRoute({
              request,
              startServerWithSchema,
              createAuthenticatedAdmin,
              executeQuery,
            })
          }
        })
      }
    )
  })
})
