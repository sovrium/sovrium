/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  COPY_CEILING,
  copyTakenValues,
  isWritten,
  putValuesBack,
  type LeavingColumn,
  type ValuesToPutBack,
} from './dropped-data-copy'

const state = { dir: '' }
const config = () => ({ dialect: 'sqlite' as const, path: join(state.dir, 'app.db') })

const run = (...statements: readonly string[]): void => {
  const db = new Database(config().path)
  statements.forEach((statement) => db.run(statement))
  db.close()
}

const rooms = (): readonly unknown[] => {
  const db = new Database(config().path)
  try {
    return (db.query('SELECT room FROM bookings ORDER BY id').all() as { room: unknown }[]).map(
      ({ room }) => room
    )
  } finally {
    db.close()
  }
}

const stages = (): readonly unknown[] => {
  const db = new Database(config().path)
  const all = db.query('SELECT stage FROM bookings ORDER BY id').values().flat()
  db.close()
  return all
}

const TEXT = { type: 'single-line-text' }
const ROOM: LeavingColumn = { table: 'bookings', column: 'room', before: TEXT, after: undefined }

const taken = async (...leaving: readonly LeavingColumn[]) =>
  Effect.runPromise(copyTakenValues(config(), leaving))

const putBack = async (copy: Omit<ValuesToPutBack, 'wasGone'>, wasGone = false) =>
  Effect.runPromise(putValuesBack(config(), { ...copy, wasGone }))

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'sovrium-dropped-data-'))
  run(
    'CREATE TABLE bookings (id INTEGER PRIMARY KEY, client TEXT, room TEXT)',
    "INSERT INTO bookings (client, room) VALUES ('Ada', 'Studio A'), ('Ben', NULL), ('Cid', '  ')"
  )
})

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true })
})

describe('copyTakenValues and putValuesBack', () => {
  test('counts and copies the values of a detail that goes, blank text left out', async () => {
    const [room] = await taken(ROOM)
    expect(room).toEqual({
      count: 1,
      copy: { table: 'bookings', column: 'room', rows: [{ id: 1, value: 'Studio A' }] },
    })
    run('UPDATE bookings SET room = NULL')
    expect(await putBack(room!.copy)).toBe(true)
    expect(rooms()).toEqual(['Studio A', null, null])
  })

  test('never overwrites a value entered since, only one the detail came back with', async () => {
    const [room] = await taken(ROOM)
    run("UPDATE bookings SET room = 'Studio B' WHERE id = 1")
    await putBack(room!.copy)
    expect(rooms()[0]).toBe('Studio B')
    await putBack(room!.copy, true)
    expect(rooms()[0]).toBe('Studio A')
  })

  test('takes a cell that still holds what the detail came back with, whoever filled it since keeps hers', async () => {
    for (const [type, filled, kept, since] of [
      ['TEXT', "'New'", 'Won', "'Lost'"],
      ['INTEGER', 'true', 0, '7'],
      ['NUMERIC', '12.5', 3.25, '4'],
      ['TEXT', `'["A"]'`, '["B"]', `'["C"]'`],
    ] as const) {
      run(`ALTER TABLE bookings ADD COLUMN stage ${type} DEFAULT ${filled}`)
      run(
        `UPDATE bookings SET stage = ${since} WHERE id = 2`,
        'UPDATE bookings SET stage = NULL WHERE id = 3'
      )
      const copy = {
        table: 'bookings',
        column: 'stage',
        rows: [1, 2, 3].map((id) => ({ id, value: kept })),
      }
      const [, hers] = stages()
      // Twice: the second one changes nothing.
      for (const _ of [1, 2]) {
        expect(await putBack(copy)).toBe(true)
        expect(stages()).toEqual([kept, hers, kept])
      }
      run('ALTER TABLE bookings DROP COLUMN stage')
    }
  })

  test('answers an unknown number for a detail or kind of thing under another name yet', async () => {
    const counts = await taken(
      { ...ROOM, column: 'engineer' },
      { ...ROOM, table: 'invoices', column: 'amount' }
    )
    expect(counts.map(({ count, copy }) => [count, copy.rows])).toEqual([
      [null, []],
      [null, []],
    ])
  })

  test('answers an unknown number for a detail it finds and cannot read', async () => {
    run('CREATE TABLE notes (body TEXT)', "INSERT INTO notes VALUES ('Call back')")
    const counts = await taken(
      { ...ROOM, table: 'notes', column: 'body' },
      { ...ROOM, column: 'the room' }
    )
    expect(counts.map(({ count, copy }) => [count, copy.rows])).toEqual([
      [null, []],
      [null, []],
    ])
  })

  test('counts the numbers the app gives, and keeps none: it gives them again', async () => {
    run('ALTER TABLE bookings ADD COLUMN number INTEGER', 'UPDATE bookings SET number = id')
    const [number] = await taken({ ...ROOM, column: 'number', before: { type: 'autonumber' } })
    expect(number).toMatchObject({ count: 3, copy: { rows: [] } })
  })

  test('answers an unknown number for a database it cannot read', async () => {
    await Bun.write(config().path, 'not a database at all, and long enough to be read as one')
    expect((await taken(ROOM))[0]).toMatchObject({ count: null, copy: { rows: [] } })
  })

  test('answers that nothing was written when the detail is not there', async () => {
    const rows = [{ id: 1, value: 'x' }]
    expect(await putBack({ table: 'bookings', column: 'engineer', rows })).toBe(false)
    expect(await putBack({ table: 'bookings', column: 'room" = 1 --', rows })).toBe(false)
  })

  test('counts past what a copy keeps, for a detail that goes and one that changes', async () => {
    run(
      `WITH RECURSIVE more(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM more WHERE n <= ${COPY_CEILING})
       INSERT INTO bookings (client, room) SELECT 'Client', 'Room ' || n FROM more`
    )
    const both = await taken(ROOM, { ...ROOM, after: { type: 'integer' } })
    for (const { count, copy } of both) {
      expect(count).toBe(COPY_CEILING + 2)
      expect(copy.rows).toHaveLength(COPY_CEILING)
    }
  })

  test('puts back more values than one statement takes, each exactly as it was', async () => {
    run('ALTER TABLE bookings ADD COLUMN price REAL', 'DELETE FROM bookings')
    const prices = Array.from({ length: 25_000 }, (_, at) => Math.sqrt(at + 2) * 1e5)
    const db = new Database(config().path)
    const add = db.prepare('INSERT INTO bookings (room, price) VALUES (?, ?)')
    db.transaction(() => prices.forEach((price, at) => add.run(`"Loft" ${at} \\ é`, price)))()
    db.close()
    const copies = await taken(ROOM, { ...ROOM, column: 'price', before: { type: 'decimal' } })
    run('UPDATE bookings SET room = NULL, price = NULL')
    for (const { copy } of copies) expect(await putBack(copy)).toBe(true)
    const again = await taken(ROOM, { ...ROOM, column: 'price', before: { type: 'decimal' } })
    expect(again).toEqual(copies)
    expect(again[1]!.copy.rows.map(({ value }) => value)).toEqual(prices)
  })

  test('keeps the values a changed detail loses, and puts them back where nothing else came', async () => {
    const options = ['Studio A', 'Studio B', 'Studio C']
    const before = { type: 'single-select', options, required: true, default: 'Studio B' }
    const after = { ...before, options: ['Studio B', 'Studio C'] }
    run("INSERT INTO bookings (client, room) VALUES ('Dee', 'Studio A'), ('Eve', 'Studio C')")
    const [room] = await taken({ ...ROOM, before, after })
    expect(room).toEqual({
      count: 2,
      copy: {
        table: 'bookings',
        column: 'room',
        asText: true,
        rows: [
          { id: 1, value: 'Studio A', left: 'Studio B' },
          { id: 4, value: 'Studio A', left: 'Studio B' },
        ],
      },
    })
    // The change put the default in; somebody then moved the fourth booking.
    run(
      "UPDATE bookings SET room = 'Studio B' WHERE id = 1",
      "UPDATE bookings SET room = 'Studio C' WHERE id = 4"
    )
    await putBack(room!.copy)
    expect(rooms()).toEqual(['Studio A', null, '  ', 'Studio C', 'Studio C'])
  })
})

describe('isWritten', () => {
  test('is false for nothing and for blank text alone', () => {
    expect([null, undefined, '', ' \n'].map(isWritten)).toEqual([false, false, false, false])
    expect(['a', 0, false].map(isWritten)).toEqual([true, true, true])
  })
})
