/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { Effect } from 'effect'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { maskedRelation, type LookupReadMaskSpec } from './lookup-read-mask'

const SQLITE = beyondOrganizations(dialectOf('sqlite'))

/**
 * A lookup of a lookup is masked per row: the value a badge copies from its
 * ticket, which copies it from a registration, is kept on a badge whose every
 * hop the reader may read, and read as empty on the others. The badge's
 * `holder` stands in for the view's computed column; what is pinned is the
 * mask laid over it.
 */

let priorDatabaseUrl: string | undefined

beforeAll(() => {
  priorDatabaseUrl = process.env.DATABASE_URL
  delete process.env.DATABASE_URL
})

afterAll(() => {
  if (priorDatabaseUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = priorDatabaseUrl
})

const badgeDesk = () => {
  const sqlite = new Database(':memory:')
  sqlite.run(
    'CREATE TABLE registrations (id INTEGER PRIMARY KEY, attendee TEXT, visibility TEXT, region TEXT, deleted_at TEXT)'
  )
  sqlite.run(
    'CREATE TABLE tickets (id INTEGER PRIMARY KEY, code TEXT, registration INTEGER, region TEXT, deleted_at TEXT)'
  )
  sqlite.run(
    'CREATE TABLE badges (id INTEGER PRIMARY KEY, serial TEXT, ticket INTEGER, holder TEXT, deleted_at TEXT)'
  )
  sqlite.run(
    "INSERT INTO registrations VALUES (1, 'Lena Hoffmann', 'team', 'north', NULL), (2, 'Omar Said', 'private', 'north', NULL), (3, 'Ana Lopez', 'team', 'south', NULL)"
  )
  sqlite.run(
    "INSERT INTO tickets VALUES (1, 'T-101', 2, 'north', NULL), (2, 'T-102', 1, 'north', NULL), (3, 'T-103', 3, 'south', NULL), (4, 'T-104', 1, 'north', '2026-10-01')"
  )
  sqlite.run(
    "INSERT INTO badges VALUES (1, 'B-501', 1, 'Omar Said', NULL), (2, 'B-502', 2, 'Lena Hoffmann', NULL), (3, 'B-503', 3, 'Ana Lopez', NULL), (4, 'B-504', NULL, NULL, NULL), (5, 'B-505', 4, 'Lena Hoffmann', NULL)"
  )
  return { sqlite, runner: drizzle({ client: sqlite }) }
}

const chainMask = (
  hops: Extract<LookupReadMaskSpec['link'], { readonly kind: 'chain' }>['hops']
): LookupReadMaskSpec => ({
  lookup: 'holder',
  relatedTable: 'tickets',
  relatedField: 'attendee_name',
  readable: undefined,
  link: { kind: 'chain', hops },
})

const teamOnly = { field: 'visibility', operator: 'eq', value: 'team' } as const

const holders = async (masks: readonly LookupReadMaskSpec[]) => {
  const { sqlite, runner } = badgeDesk()
  const relation = await Effect.runPromise(
    maskedRelation({ runner, dialect: SQLITE }, 'badges', masks)
  )
  const rows = runner.all<{ id: number; holder: string | null }>(
    sql`SELECT id, holder FROM ${relation} ORDER BY id`
  )
  sqlite.close()
  return Object.fromEntries(rows.map((row) => [row.id, row.holder]))
}

describe('maskedRelation — a lookup of a lookup', () => {
  test('keeps the value on the rows whose every hop is readable, and empties the others', async () => {
    expect(
      await holders([
        chainMask([
          { column: 'ticket', relatedTable: 'tickets', readable: undefined },
          { column: 'registration', relatedTable: 'registrations', readable: teamOnly },
        ]),
      ])
    ).toEqual({ 1: null, 2: 'Lena Hoffmann', 3: 'Ana Lopez', 4: null, 5: null })
  })

  test('judges the record in between by its own rule too', async () => {
    expect(
      await holders([
        chainMask([
          {
            column: 'ticket',
            relatedTable: 'tickets',
            readable: { field: 'region', operator: 'eq', value: 'north' },
          },
          { column: 'registration', relatedTable: 'registrations', readable: teamOnly },
        ]),
      ])
    ).toEqual({ 1: null, 2: 'Lena Hoffmann', 3: null, 4: null, 5: null })
  })

  test('a chain with no hop is empty on every row', async () => {
    expect(await holders([chainMask([])])).toEqual({ 1: null, 2: null, 3: null, 4: null, 5: null })
  })

  test('leaves the relation as it is when no mask applies', async () => {
    expect(await holders([])).toEqual({
      1: 'Omar Said',
      2: 'Lena Hoffmann',
      3: 'Ana Lopez',
      4: null,
      5: 'Lena Hoffmann',
    })
  })
})

/**
 * A lookup of a lookup that copies a list: a badge copies its ticket's guest
 * names, which the ticket joins over a many-to-many link (or over the guests
 * naming it, on the reverse road). The mask recomputes the list through the
 * badge's key over the guests the reader may read.
 */
const guestDesk = () => {
  const sqlite = new Database(':memory:')
  sqlite.run(
    'CREATE TABLE guests (id INTEGER PRIMARY KEY, attendee TEXT, visibility TEXT, admitted_on INTEGER, deleted_at TEXT)'
  )
  sqlite.run(
    'CREATE TABLE tickets (id INTEGER PRIMARY KEY, code TEXT, region TEXT, deleted_at TEXT)'
  )
  sqlite.run('CREATE TABLE tickets_guests (ticket_id INTEGER, guest_id INTEGER)')
  sqlite.run(
    'CREATE TABLE badges (id INTEGER PRIMARY KEY, serial TEXT, ticket INTEGER, holder TEXT, deleted_at TEXT)'
  )
  sqlite.run(
    "INSERT INTO guests VALUES (1, 'Lena Hoffmann', 'team', 1, NULL), (2, 'Omar Said', 'private', 1, NULL), (3, 'Ana Lopez', 'team', 3, NULL), (4, 'Jonas Weber', 'team', 3, '2026-10-01')"
  )
  sqlite.run(
    "INSERT INTO tickets VALUES (1, 'T-101', 'north', NULL), (2, 'T-102', 'north', NULL), (3, 'T-103', 'south', NULL), (4, 'T-104', 'north', '2026-10-01')"
  )
  sqlite.run(
    'INSERT INTO tickets_guests VALUES (1, 1), (1, 2), (2, 2), (3, 1), (3, 3), (3, 4), (4, 1)'
  )
  sqlite.run(
    "INSERT INTO badges VALUES (1, 'B-501', 1, 'Lena Hoffmann, Omar Said', NULL), (2, 'B-502', 2, 'Omar Said', NULL), (3, 'B-503', 3, 'Ana Lopez, Lena Hoffmann', NULL), (4, 'B-504', NULL, NULL, NULL), (5, 'B-505', 4, 'Lena Hoffmann', NULL)"
  )
  return { sqlite, runner: drizzle({ client: sqlite }) }
}

const listMask = (
  list: NonNullable<Extract<LookupReadMaskSpec['link'], { readonly kind: 'chain' }>['list']>,
  ticketRule?: { readonly field: string; readonly operator: string; readonly value: string }
): LookupReadMaskSpec => ({
  lookup: 'holder',
  relatedTable: 'tickets',
  relatedField: 'guest_names',
  readable: undefined,
  link: {
    kind: 'chain',
    hops: [{ column: 'ticket', relatedTable: 'tickets', readable: ticketRule }],
    list,
  },
})

const guestHolders = async (mask: LookupReadMaskSpec, query = 'ORDER BY id') => {
  const { sqlite, runner } = guestDesk()
  const relation = await Effect.runPromise(
    maskedRelation({ runner, dialect: SQLITE }, 'badges', [mask])
  )
  const rows = runner.all<{ id: number; holder: string | null }>(
    sql`SELECT id, holder FROM ${relation} ${sql.raw(query)}`
  )
  sqlite.close()
  return rows
}

const junctionList = {
  kind: 'junction',
  sourceTable: 'tickets',
  linkTable: 'tickets_guests',
  relatedTable: 'guests',
  relatedField: 'attendee',
  readable: teamOnly,
} as const

const junctionIds = async (where: string) =>
  (await guestHolders(listMask(junctionList), `WHERE ${where} ORDER BY id`)).map((r) => r.id)

describe('maskedRelation — a lookup of a lookup that copies a list', () => {
  test('keeps on each row only the listed names the reader may read', async () => {
    const rows = await guestHolders(listMask(junctionList))
    expect(Object.fromEntries(rows.map((row) => [row.id, row.holder]))).toEqual({
      1: 'Lena Hoffmann',
      2: null,
      3: 'Ana Lopez, Lena Hoffmann',
      4: null,
      5: null,
    })
  })

  test('a filter finds her own name and never a hidden one', async () => {
    expect(await junctionIds("holder = 'Lena Hoffmann'")).toEqual([1])
    expect(await junctionIds("holder LIKE '%Omar%'")).toEqual([])
  })

  test('judges the record in between by its own rule too', async () => {
    const rows = await guestHolders(
      listMask(junctionList, { field: 'region', operator: 'eq', value: 'south' })
    )
    expect(Object.fromEntries(rows.map((row) => [row.id, row.holder]))).toEqual({
      1: null,
      2: null,
      3: 'Ana Lopez, Lena Hoffmann',
      4: null,
      5: null,
    })
  })

  test('a list table with no rule keeps every live name', async () => {
    const rows = await guestHolders(listMask({ ...junctionList, readable: undefined }))
    expect(rows.find((row) => row.id === 1)?.holder).toBe('Lena Hoffmann, Omar Said')
  })

  test('orders the list as the display does, by code unit, and drops an empty item', async () => {
    const { sqlite, runner } = guestDesk()
    sqlite.run(
      "INSERT INTO guests VALUES (5, 'Zoé Martin', 'team', 2, NULL), (6, 'ana Ruiz', 'team', 2, NULL), (7, 'Élodie Brun', 'team', 2, NULL), (8, '', 'team', 2, NULL)"
    )
    sqlite.run('INSERT INTO tickets_guests VALUES (2, 5), (2, 6), (2, 7), (2, 8)')
    const relation = await Effect.runPromise(
      maskedRelation({ runner, dialect: SQLITE }, 'badges', [listMask(junctionList)])
    )
    const rows = runner.all<{ holder: string | null }>(
      sql`SELECT holder FROM ${relation} WHERE id = 2`
    )
    sqlite.close()
    expect(rows[0]?.holder).toBe('Zoé Martin, ana Ruiz, Élodie Brun')
  })

  test('recomputes a reverse list over the guests naming the ticket', async () => {
    const rows = await guestHolders(
      listMask({ ...junctionList, kind: 'reverse', column: 'admitted_on' })
    )
    expect(Object.fromEntries(rows.map((row) => [row.id, row.holder]))).toEqual({
      1: 'Lena Hoffmann',
      2: null,
      3: 'Ana Lopez',
      4: null,
      5: null,
    })
  })
})
