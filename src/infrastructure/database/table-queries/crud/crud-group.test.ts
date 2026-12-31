/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { getDb, resetDbCache } from '@/infrastructure/database/drizzle/db'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { computeGroupedAggregations } from './crud-group'

/**
 * The first level of a grouping bounded by value, on SQLite: the statement
 * answers only the first groups and, on each row, how many the level holds.
 * `crud-group.pg.test.ts` holds the same cases on PostgreSQL.
 */

/** Twelve hotels, entered last name first, two orders each, in two teams. */
const HOTEL_ROWS = Array.from({ length: 12 }, (_, i) => `Hotel ${String(12 - i).padStart(2, '0')}`)
  .flatMap((hotel) => [`('${hotel}', 'Rooms')`, `('${hotel}', 'Spa')`])
  .join(', ')

/** Three valued groups, then one empty value and two missing ones: one empty group. */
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

let priorDatabaseUrl: string | undefined
let tempDir: string

beforeAll(() => {
  priorDatabaseUrl = process.env['DATABASE_URL']
  tempDir = mkdtempSync(join(tmpdir(), 'sovrium-crud-group-'))
  const dbPath = join(tempDir, 'group.db')
  const raw = new BunSqlite(dbPath)
  raw.run('CREATE TABLE orders (id INTEGER PRIMARY KEY AUTOINCREMENT, hotel TEXT, team TEXT)')
  raw.run(`INSERT INTO orders (hotel, team) VALUES ${HOTEL_ROWS}`)
  raw.run('CREATE TABLE stays (id INTEGER PRIMARY KEY AUTOINCREMENT, city TEXT)')
  raw.run(`INSERT INTO stays (city) VALUES ${STAY_ROWS}`)
  raw.run('CREATE TABLE buyers (id INTEGER PRIMARY KEY AUTOINCREMENT, buyer TEXT, rooms INTEGER)')
  raw.run(`INSERT INTO buyers (buyer, rooms) VALUES ${BUYER_ROWS}`)
  raw.close()
  process.env['DATABASE_URL'] = `file:${dbPath}`
  resetDbCache()
})

afterAll(() => {
  resetDbCache()
  if (priorDatabaseUrl !== undefined) process.env['DATABASE_URL'] = priorDatabaseUrl
  else delete process.env['DATABASE_URL']
  rmSync(tempDir, { recursive: true, force: true })
})

const groupsOf = (
  levels: readonly string[],
  firstLevelLimit?: number,
  tableName = 'orders',
  caseFoldedSortFields: readonly string[] = []
) =>
  Effect.runPromise(
    computeGroupedAggregations(getDb(), beyondOrganizations(dialectOf('sqlite')), {
      tableName,
      levels: levels.map((field) => ({ field })),
      aggregate: {},
      order: { kind: 'first-seen', caseFoldedSortFields },
      ...(firstLevelLimit === undefined ? {} : { firstLevelLimit }),
    })
  )

describe('computeGroupedAggregations with firstLevelLimit', () => {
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
    expect(second?.some((row) => row.levelTotal !== undefined)).toBe(false)
  })

  test('without it, every group in the order the rows first meet them, and no total', async () => {
    const [first] = await groupsOf(['hotel'])
    expect(first).toHaveLength(12)
    expect(first?.[0]?.values[0]).toBe('Hotel 12')
    expect(first?.[0]?.levelTotal).toBeUndefined()
  })

  test('counts an empty value and a missing one as ONE group, sorted last', async () => {
    const [first] = await groupsOf(['city'], 4, 'stays')
    const answered = first?.map((row) => [row.values[0], row.count]) ?? []
    expect(answered.slice(0, 3)).toEqual([
      ['Arles', 2],
      ['Lyon', 1],
      ['Nice', 1],
    ])
    // The two halves of the empty group, in either order: they share one rank.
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
})
