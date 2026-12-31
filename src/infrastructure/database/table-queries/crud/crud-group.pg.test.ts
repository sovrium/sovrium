/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { computeGroupedAggregations } from './crud-group'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

/**
 * `crud-group.test.ts`'s bounded first level, on PostgreSQL: the same rows,
 * the same answers. An empty value and a missing one share the last rank on
 * both engines, and mixed-case text comes in the order a list sorts it on
 * both, never in either engine's collation.
 */

const dockerReachable = postgresContainerGate(
  'crud-group.pg',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const HOTEL_ROWS = Array.from({ length: 12 }, (_, i) => `Hotel ${String(12 - i).padStart(2, '0')}`)
  .flatMap((hotel) => [`('${hotel}', 'Rooms')`, `('${hotel}', 'Spa')`])
  .join(', ')
const STAY_ROWS = "('Lyon'), ('Arles'), (''), (NULL), ('Nice'), (NULL), ('Arles')"

/** Buyers typed in mixed case, and a room count whose text order is not its numeric order. */
const BUYER_ROWS =
  "('Zinc', 9), ('bistro 02', 100), ('atelier-sud', 10), ('Atelier Nord', 9), ('Bistro 01', 10), ('atelier sud', 100), ('atelier nord', 9)"

/** The order a list sorts the buyers in: capitals ignored, then by their characters. */
const BUYERS_IN_LIST_ORDER = [
  'Atelier Nord',
  'atelier nord',
  'atelier sud',
  'atelier-sud',
  'Bistro 01',
  'bistro 02',
  'Zinc',
]

const groupsOf = (
  levels: readonly string[],
  firstLevelLimit?: number,
  tableName = 'orders',
  caseFoldedSortFields: readonly string[] = []
) =>
  Effect.runPromise(
    computeGroupedAggregations(getDb(), beyondOrganizations(dialectOf('postgres')), {
      tableName,
      levels: levels.map((field) => ({ field })),
      aggregate: {},
      order: { kind: 'first-seen', caseFoldedSortFields },
      ...(firstLevelLimit === undefined ? {} : { firstLevelLimit }),
    })
  )

describe.skipIf(!dockerReachable)(
  'computeGroupedAggregations with firstLevelLimit (PostgreSQL)',
  () => {
    let container: StartedPostgreSqlContainer
    let priorDatabaseUrl: string | undefined

    beforeAll(async () => {
      container = await startPostgresTestContainer()
      const client = new SQL(container.getConnectionUri(), { max: 1 })
      await client.unsafe('CREATE TABLE orders (id SERIAL PRIMARY KEY, hotel TEXT, team TEXT)')
      await client.unsafe(`INSERT INTO orders (hotel, team) VALUES ${HOTEL_ROWS}`)
      await client.unsafe('CREATE TABLE stays (id SERIAL PRIMARY KEY, city TEXT)')
      await client.unsafe(`INSERT INTO stays (city) VALUES ${STAY_ROWS}`)
      await client.unsafe('CREATE TABLE buyers (id SERIAL PRIMARY KEY, buyer TEXT, rooms INTEGER)')
      await client.unsafe(`INSERT INTO buyers (buyer, rooms) VALUES ${BUYER_ROWS}`)
      await client.close()
      priorDatabaseUrl = process.env['DATABASE_URL']
      process.env['DATABASE_URL'] = container.getConnectionUri()
      resetDbCache()
    }, 120_000)

    afterAll(async () => {
      resetDbCache()
      if (priorDatabaseUrl !== undefined) process.env['DATABASE_URL'] = priorDatabaseUrl
      else delete process.env['DATABASE_URL']
      await container?.stop()
    })

    test('answers the first groups by value, each carrying how many the level holds', async () => {
      const [first] = await groupsOf(['hotel'], 5)
      expect(first?.map((row) => row.values[0])).toEqual([
        'Hotel 01',
        'Hotel 02',
        'Hotel 03',
        'Hotel 04',
        'Hotel 05',
      ])
      expect(first?.map((row) => row.count)).toEqual([2, 2, 2, 2, 2])
      expect(first?.every((row) => row.levelTotal === 12)).toBe(true)
    })

    test('bounds the first level only: a deeper level is answered whole', async () => {
      const [first, second] = await groupsOf(['hotel', 'team'], 3)
      expect(first).toHaveLength(3)
      expect(second).toHaveLength(24)
    })

    test('counts an empty value and a missing one as ONE group, sorted last', async () => {
      const [first] = await groupsOf(['city'], 4, 'stays')
      const answered = first?.map((row) => [row.values[0], row.count]) ?? []
      expect(answered.slice(0, 3)).toEqual([
        ['Arles', 2],
        ['Lyon', 1],
        ['Nice', 1],
      ])
      expect(answered.slice(3)).toContainEqual(['', 1])
      expect(answered.slice(3)).toContainEqual([null, 2])
      expect(first?.every((row) => row.levelTotal === 4)).toBe(true)
    })

    test('a bound before the empty group leaves both of its halves out', async () => {
      const [first] = await groupsOf(['city'], 3, 'stays')
      expect(first?.map((row) => row.values[0])).toEqual(['Arles', 'Lyon', 'Nice'])
      expect(first?.every((row) => row.levelTotal === 4)).toBe(true)
    })

    test('orders a text field as a list sorts it: capitals ignored, then by its characters', async () => {
      const [first] = await groupsOf(['buyer'], 7, 'buyers', ['buyer'])
      expect(first?.map((row) => row.values[0])).toEqual(BUYERS_IN_LIST_ORDER)
      const [bounded] = await groupsOf(['buyer'], 3, 'buyers', ['buyer'])
      expect(bounded?.map((row) => row.values[0])).toEqual(BUYERS_IN_LIST_ORDER.slice(0, 3))
      expect(bounded?.every((row) => row.levelTotal === 7)).toBe(true)
    })

    test('orders a number by its value, never as text', async () => {
      const [first] = await groupsOf(['rooms'], 3, 'buyers', ['buyer'])
      expect(first?.map((row) => Number(row.values[0]))).toEqual([9, 10, 100])
    })
  }
)
