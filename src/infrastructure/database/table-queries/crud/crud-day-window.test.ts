/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { sql, type SQL } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { Effect } from 'effect'
import { zonedEndOfIsoDate, zonedStartOfIsoDate } from '@/domain/kernel/time/zoned-calendar'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { readDayWindow } from './crud-day-window'
import type {
  DayFieldKind,
  DayWindowQuery,
} from '@/application/ports/repositories/tables/day-window-read'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The day window on a real SQLite database: which days each record covers, in
 * the start field's zone, and the order that picks a day's first records. The
 * same cases answer the same on PostgreSQL (the calendar specs run both).
 */

const ZONE = 'Europe/Paris'

/** `[id, title, starts_at, ends_at, day_on, day_end, created_at]`. */
const EVENTS: readonly (readonly (string | number | null)[])[] = [
  // 00:30 on 29 March in Paris, the night the clocks go forward (a 23-hour day).
  [1, 'spring-forward', '2026-03-28T23:30:00.000Z', null, null, null, '2026-03-28T23:30:00.000Z'],
  // 00:30 on 30 March in Paris, the first hour after the 23-hour day.
  [2, 'after-spring', '2026-03-29T22:30:00.000Z', null, null, null, '2026-03-29T22:30:00.000Z'],
  // 23:59 on 25 October in Paris, the 25th hour of the day the clocks go back.
  [3, 'autumn-last-hour', '2026-10-25T22:59:00.000Z', null, null, null, '2026-10-25T22:59:00.000Z'],
  // 00:30 on 25 October in Paris.
  [
    4,
    'autumn-first-hour',
    '2026-10-24T22:30:00.000Z',
    null,
    null,
    null,
    '2026-10-24T22:30:00.000Z',
  ],
  // Ends at midnight in Paris: it does not cover 11 March.
  [5, 'midnight-end', '2026-03-10T09:00:00.000Z', '2026-03-10T23:00:00.000Z', null, null, null],
  // Bad data, the end before the start: its start's day only.
  [6, 'end-first', '2026-03-12T10:00:00.000Z', '2026-03-11T10:00:00.000Z', null, null, null],
  [7, 'no-start', null, '2026-03-12T10:00:00.000Z', '2026-03-10', null, '2026-03-12T10:00:00.000Z'],
  [8, 'no-end', '2026-03-13T10:00:00.000Z', null, '2026-03-10', '2026-03-12', null],
  [9, 'all-year', '2026-01-01T10:00:00.000Z', '2026-12-31T10:00:00.000Z', '2026-03-11', null, null],
  [10, 'tie-short', '2026-03-13T10:00:00.000Z', null, null, null, null],
  [11, 'tie-long', '2026-03-13T10:00:00.000Z', '2026-03-13T12:00:00.000Z', null, null, null],
  // Stored with an offset: 23:30 UTC on the 13th is 00:30 on the 14th in Paris.
  [12, 'offset', '2026-03-14T00:30:00+01:00', null, '2026-03-31', '2026-04-02', null],
]

/**
 * A SQLite database holding {@link EVENTS} as a table with a computed column
 * stores them: its rows in `day_events_base`, read through the `day_events` view.
 */
const eventsDb = (): { readonly db: PortableDb; readonly statements: string[] } => {
  const client = drizzle({ client: new Database(':memory:') })
  client.run(
    sql.raw(
      'CREATE TABLE day_events_base (id INTEGER PRIMARY KEY, title TEXT, starts_at TEXT, ends_at TEXT, day_on TEXT, day_end TEXT, created_at TEXT, deleted_at TEXT, client INTEGER)'
    )
  )
  client.run(
    sql.raw('CREATE VIEW day_events AS SELECT *, NULL AS client_tier FROM day_events_base')
  )
  EVENTS.forEach(([id, title, starts, ends, day, dayEnd, created]) =>
    client.run(
      sql`INSERT INTO day_events_base (id, title, starts_at, ends_at, day_on, day_end, created_at) VALUES (${id}, ${title}, ${starts}, ${ends}, ${day}, ${dayEnd}, ${created})`
    )
  )
  const statements: string[] = []
  const runner = {
    all: (query: SQL) => {
      statements.push(new SQLiteDialect().sqlToQuery(query).sql)
      return client.all(query)
    },
  }
  // The catalog questions go to the client, the two reads to a transaction (no snapshot batch here)
  const db = { ...runner, transaction: async (body: (tx: unknown) => unknown) => body(runner) }
  return { db: db as unknown as PortableDb, statements }
}

/** The days from `start`, `count` of them, as the read names them for a field of `kind`. */
const daysFrom = (start: string, count: number, kind: DayFieldKind) =>
  Array.from({ length: count }, (_, index) => {
    const day = new Date(Date.parse(`${start}T00:00:00Z`) + index * 86_400_000)
      .toISOString()
      .slice(0, 10)
    return kind === 'day'
      ? { day, from: day, until: day }
      : {
          day,
          from: zonedStartOfIsoDate(day, ZONE).toISOString(),
          until: zonedEndOfIsoDate(day, ZONE).toISOString(),
        }
  })

/** The app's tables: `day_events` computes a lookup, so its rows are stored apart from its view. */
const TABLES = [
  { id: 1, name: 'clients', fields: [{ id: 1, name: 'tier', type: 'single-line-text' }] },
  {
    id: 2,
    name: 'day_events',
    fields: [
      { id: 1, name: 'starts_at', type: 'datetime' },
      { id: 2, name: 'ends_at', type: 'datetime' },
      { id: 3, name: 'client', type: 'relationship', relatedTable: 'clients' },
      {
        id: 4,
        name: 'client_tier',
        type: 'lookup',
        relationshipField: 'client',
        relatedField: 'tier',
      },
    ],
  },
] as unknown as DayWindowQuery['tables']

const STARTS = { field: 'starts_at', kind: 'instant' } as const
/** More records per day than any day of the fixture holds. */
const EVERY = { kind: 'first', perDay: 100 } as const
const ENDS = { field: 'ends_at', kind: 'instant' } as const

/** Read `query` over the events; each day as `day: count [ids]`, and the rows' ids in order. */
const read = async (query: Omit<DayWindowQuery, 'tableName'>) => {
  const { db, statements } = eventsDb()
  const answer = await Effect.runPromise(
    readDayWindow(db, beyondOrganizations(dialectOf('sqlite')), {
      tableName: 'day_events',
      ...query,
    })
  )
  return {
    days: Object.fromEntries(
      answer.days.map(({ day, count, ids }) => [
        day,
        `${count} [${[...ids].map(Number).toSorted((a, b) => a - b)}]`,
      ])
    ),
    rows: answer.rows.map((row) => Number(row['id'])),
    total: answer.total,
    statements,
  }
}

describe('readDayWindow on SQLite', () => {
  test('a day is cut in the field zone across the 23-hour day', async () => {
    const answer = await read({
      start: STARTS,
      days: daysFrom('2026-03-28', 3, 'instant'),
      keep: EVERY,
    })
    expect(answer.days).toEqual({ '2026-03-29': '1 [1]', '2026-03-30': '1 [2]' })
  })

  test('a day is cut in the field zone across the 25-hour day', async () => {
    const answer = await read({
      start: STARTS,
      days: daysFrom('2026-10-24', 3, 'instant'),
      keep: EVERY,
    })
    expect(answer.days).toEqual({ '2026-10-25': '2 [3,4]' })
  })

  test('a span covers each day from start to end: not the day an end at midnight starts, only the start day when the end is missing or before it', async () => {
    const answer = await read({
      start: STARTS,
      end: ENDS,
      days: daysFrom('2026-03-09', 7, 'instant'),
      keep: EVERY,
    })
    expect(answer.days).toEqual({
      '2026-03-09': '1 [9]',
      '2026-03-10': '2 [5,9]',
      '2026-03-11': '1 [9]',
      '2026-03-12': '2 [6,9]',
      '2026-03-13': '4 [8,9,10,11]',
      '2026-03-14': '2 [9,12]',
      '2026-03-15': '1 [9]',
    })
    // A record with no start is on no day; the year-long one counts once in the total.
    expect(answer.total).toBe(7)
  })

  test('a date field is placed by the day it stores, with and without an end', async () => {
    const alone = await read({
      start: { field: 'day_on', kind: 'day' },
      days: daysFrom('2026-03-09', 7, 'day'),
      keep: EVERY,
    })
    expect(alone.days).toEqual({ '2026-03-10': '2 [7,8]', '2026-03-11': '1 [9]' })
    const spanning = await read({
      start: { field: 'day_on', kind: 'day' },
      end: { field: 'day_end', kind: 'day' },
      days: daysFrom('2026-03-29', 6, 'day'),
      keep: EVERY,
    })
    expect(spanning.days).toEqual({
      '2026-03-31': '1 [12]',
      '2026-04-01': '1 [12]',
      '2026-04-02': '1 [12]',
    })
  })

  test('a created-at field places records like any instant', async () => {
    const answer = await read({
      start: { field: 'created_at', kind: 'instant' },
      days: daysFrom('2026-03-09', 7, 'instant'),
      keep: EVERY,
    })
    expect(answer.days).toEqual({ '2026-03-12': '1 [7]' })
  })

  test("a day's first records follow the start, the longer first, then the id, the same for the day read whole", async () => {
    const days = daysFrom('2026-03-09', 7, 'instant')
    const first = await read({ start: STARTS, end: ENDS, days, keep: { kind: 'first', perDay: 2 } })
    const whole = await read({
      start: STARTS,
      end: ENDS,
      days,
      keep: { kind: 'day', day: '2026-03-13', offset: 0, limit: 100 },
    })
    // 13 March, whole: the year-long event, then at 10:00 the one ending at noon, then the two without an end.
    expect(whole.rows).toEqual([9, 11, 8, 10])
    expect(whole.days['2026-03-13']).toBe('4 [8,9,10,11]')
    expect(first.days['2026-03-13']).toBe(`4 [${[9, 11].toSorted((a, b) => a - b)}]`)
    expect(first.rows.filter((id) => whole.rows.includes(id)).slice(0, 2)).toEqual([9, 11])
  })

  test("a day read from an offset answers the next records of its order, at most its limit, the day's count whole", async () => {
    const days = daysFrom('2026-03-09', 7, 'instant')
    const page = (offset: number, limit: number) =>
      read({
        start: STARTS,
        end: ENDS,
        days,
        keep: { kind: 'day', day: '2026-03-13', offset, limit },
      })
    const [first, second, past] = await Promise.all([page(0, 2), page(2, 2), page(4, 2)])
    expect(first.rows).toEqual([9, 11])
    expect(second.rows).toEqual([8, 10])
    expect(past.rows).toEqual([])
    // Every page carries every day's count, the whole of the 13th's included.
    ;[first, second, past].forEach((answer) =>
      expect(answer.days['2026-03-13']?.startsWith('4 [')).toBe(true)
    )
  })

  test('a text id breaks a tie byte by byte, capitals before small letters, whatever the title', async () => {
    const client = drizzle({ client: new Database(':memory:') })
    client.run(sql.raw('CREATE TABLE tied (id TEXT PRIMARY KEY, title TEXT, starts_at TEXT)'))
    ;['b', 'B', 'a', 'A1'].forEach((id) =>
      client.run(
        sql`INSERT INTO tied (id, title, starts_at) VALUES (${id}, ${`title ${id}`}, '2026-03-13T10:00:00.000Z')`
      )
    )
    const runner = { all: (query: SQL) => client.all(query) }
    const db = {
      ...runner,
      transaction: async (body: (tx: unknown) => unknown) => body(runner),
    } as unknown as PortableDb
    const answer = await Effect.runPromise(
      readDayWindow(db, beyondOrganizations(dialectOf('sqlite')), {
        tableName: 'tied',
        start: STARTS,
        days: daysFrom('2026-03-13', 1, 'instant'),
        keep: { kind: 'first', perDay: 3 },
      })
    )
    expect(answer.rows.map((row) => row['id'])).toEqual(['A1', 'B', 'a'])
    expect(answer.days[0]?.count).toBe(4)
  })

  test('the rows paired with the days are only those the window can cover, so the pairing never reads the whole table', async () => {
    const answer = await read({
      start: STARTS,
      end: ENDS,
      days: daysFrom('2026-03-09', 7, 'instant'),
      keep: EVERY,
    })
    const sources = answer.statements.flatMap(
      (statement) =>
        /FROM \(SELECT \* FROM (.*?)\) AS "__sovrium_source"/.exec(statement)?.[1] ?? []
    )
    expect(sources).toHaveLength(2)
    sources.forEach((source) => {
      expect(source).toContain('julianday("starts_at") < julianday(?)')
      expect(source).toContain('julianday("ends_at") > julianday(?)')
    })
  })

  test('a table with a computed column pairs its stored rows with the days, and answers the same', async () => {
    const query = {
      start: STARTS,
      end: ENDS,
      days: daysFrom('2026-03-09', 7, 'instant'),
      keep: { kind: 'first', perDay: 2 },
    } as const
    const overView = await read(query)
    const overStored = await read({ ...query, tables: TABLES })
    const sources = overStored.statements.flatMap(
      (statement) =>
        /FROM \(SELECT \* FROM (.*?)\) AS "__sovrium_source"/.exec(statement)?.[1] ?? []
    )
    expect(sources).toHaveLength(2)
    sources.forEach((source) => expect(source).toStartWith('(SELECT * FROM day_events_base AS'))
    expect(overStored.days).toEqual(overView.days)
    expect(overStored.rows).toEqual(overView.rows)
    expect(overStored.total).toBe(overView.total)
  })
})
