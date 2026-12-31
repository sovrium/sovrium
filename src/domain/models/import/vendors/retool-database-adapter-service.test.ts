/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { EMPTY_APP } from '@/domain/models/app/tables/empty-app-fixture'
import { planSeedFiles } from '../seed-emission-service'
import { planTables } from '../table-mapper-service'
import {
  RETOOL_SCHEMA_PATHS,
  adaptRetoolDatabaseSnapshot,
  retoolRowsPath,
  retoolTablesOf,
} from './retool-database-adapter-service'

/** The information_schema rows the Retool Database fixture folder pins. */
const SAMPLES = join(
  import.meta.dir,
  '..',
  '..',
  '..',
  '..',
  '..',
  'scripts',
  'baselines',
  'import-sources',
  'retool-database',
  '2026-10-19',
  'samples'
)
const sample = (name: string): unknown =>
  JSON.parse(readFileSync(join(SAMPLES, `${name}.synthetic.json`), 'utf-8'))

const CUSTOMERS = {
  rows: [
    {
      id: 1,
      name: 'Ada',
      email: 'ada@example.com',
      tier: 'pro',
      tags: ['vip', 'early'],
      created_at: '2026-10-01T09:30:00+00:00',
    },
    {
      id: 2,
      name: 'Bob',
      email: null,
      tier: 'free',
      tags: null,
      created_at: '2026-10-02T10:00:00+00:00',
    },
  ],
}
const ORDERS = {
  rows: [
    {
      id: '11111111-1111-1111-1111-111111111111',
      customer_id: 2,
      total: 120.5,
      paid: true,
      ordered_on: '2026-10-03',
      meta: { channel: 'web' },
      code: 'A-1',
    },
  ],
}

const raw = new Map<string, unknown>([
  [RETOOL_SCHEMA_PATHS.columns, sample('information-schema-columns')],
  [RETOOL_SCHEMA_PATHS.tableConstraints, sample('table-constraints')],
  [RETOOL_SCHEMA_PATHS.keyColumnUsage, sample('key-column-usage')],
  [RETOOL_SCHEMA_PATHS.constraintColumnUsage, sample('constraint-column-usage')],
  [retoolRowsPath(0, 1), CUSTOMERS],
  [retoolRowsPath(1, 1), ORDERS],
])

describe('retoolTablesOf', () => {
  test('lists the tables in (schema, table) order', () => {
    expect(retoolTablesOf(raw.get(RETOOL_SCHEMA_PATHS.columns))).toEqual([
      { schema: 'public', table: 'customers' },
      { schema: 'public', table: 'orders' },
    ])
    expect(retoolRowsPath(1, 2)).toBe('raw/tables/0002/rows-0002.json')
  })
})

describe('adaptRetoolDatabaseSnapshot', () => {
  const read = adaptRetoolDatabaseSnapshot(raw)
  const [customers, orders] = read.base.tables

  test('keys records by a one-column primary key, which is not a field of its own', () => {
    expect(customers?.fields.map((field) => field.name)).toEqual([
      'name',
      'email',
      'tier',
      'tags',
      'created_at',
    ])
    expect(customers?.records.map((record) => record.sourceId)).toEqual(['1', '2'])
    expect(read.identities).toEqual({
      'public.customers': 'source-id',
      'public.orders': 'source-id',
    })
  })

  test('makes a foreign key a link to the row it references', () => {
    expect(orders?.fields.find((field) => field.name === 'customer_id')).toMatchObject({
      sourceType: 'FOREIGN KEY',
      options: { linkedTableId: 'public.customers', references: 'id' },
    })
    expect(orders?.records[0]?.values['customer_id']).toEqual({
      kind: 'link',
      table: 'public.customers',
      record: '2',
    })
  })

  test('keeps JSON as its text and a one-column UNIQUE as unique', () => {
    expect(orders?.records[0]?.values['meta']).toBe('{"channel":"web"}')
    expect(customers?.fields.find((field) => field.name === 'email')?.options?.['unique']).toBe(
      true
    )
  })

  test('maps through the table mapper and the seed: types, a relationship, a JSON document', () => {
    const plan = planTables(read.base, { tool: 'retool-database', into: EMPTY_APP })
    const types = new Map(plan.section.fields.map((one) => [`${one.table}.${one.field}`, one.type]))
    expect(types.get('orders.customer_id')).toBe('relationship')
    expect(types.get('orders.total')).toBe('decimal')
    expect(types.get('customers.tags')).toBe('array')
    expect(types.get('customers.source_created_at')).toBe('datetime')
    const seed = planSeedFiles(read.base, plan, read.identities)
    const order = seed.files.find((one) => one.table === 'orders')?.records[0]?.fields
    expect(order).toMatchObject({ customer_id: '@customers.2', meta: { channel: 'web' } })
    const ada = seed.files.find((one) => one.table === 'customers')?.records[0]?.fields
    expect(ada).toMatchObject({
      tags: ['vip', 'early'],
      source_created_at: '2026-10-01T09:30:00.000Z',
    })
  })

  test('keys a table with no primary key by row position', () => {
    const noKey = new Map(raw)
    noKey.set(RETOOL_SCHEMA_PATHS.tableConstraints, [])
    const keyless = adaptRetoolDatabaseSnapshot(noKey)
    expect(keyless.identities['public.customers']).toBe('row-position')
    expect(keyless.base.tables[0]?.records[1]?.sourceId).toBe('row-2')
  })
})
