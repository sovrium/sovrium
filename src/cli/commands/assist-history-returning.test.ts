/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from '@/domain/models/app/edit-operation-app-parts-service'
import { frenchOf } from '@/domain/models/app/edit-operation-loss-words-service'
import { returningValues, type LineGoneOver } from './assist-history-returning'
import type { KeptValue, TakenDetail } from './app-prelude-dropped-data'
import type { LastTakenTables } from '@/domain/models/app/tables/last-taken-service'

type Field = Readonly<Record<string, unknown>>

const app = (...fields: readonly Field[]) =>
  readAppParts({ tables: [{ id: 1, name: 'clients', fields }] }).entities

/** The database, holding clients with `fields` since the time it took them, `mark`. */
const holding = (mark: string | undefined, ...fields: readonly Field[]) =>
  ({
    kind: 'read',
    mark,
    tables: [{ id: 1, name: 'clients', fields }],
  }) as unknown as LastTakenTables

const COMPANY = { id: 1, name: 'company', type: 'single-line-text' }
const PHONE = { id: 2, name: 'phone', type: 'single-line-text' }
const STAGE = { id: 3, name: 'stage', type: 'single-select', options: ['New', 'Won'] }

const price = (type: string): Field => ({ id: 4, name: 'price', type })

const due = (type: string): Field => ({ id: 5, name: 'due', type })

const takenFrom = (shape: Field, more: Partial<TakenDetail> = {}): TakenDetail => ({
  table: 'clients',
  tableId: 1,
  column: String(shape['name']),
  columnId: Number(shape['id']),
  what: `${String(shape['name'])} of clients`,
  count: 2,
  shape,
  goes: true,
  ...more,
})

const lineOf = (id: string, taken: TakenDetail, ...rows: readonly KeptValue[]): LineGoneOver => ({
  id,
  took: [taken],
  copies: async () => [{ table: taken.table, column: taken.column, rows }],
})

const TWO = [
  { id: 1, value: '01' },
  { id: 2, value: '02' },
]

describe('returningValues()', () => {
  test('gives back whole a text a day could not read, and a day as a day', async () => {
    const line = lineOf(
      'a',
      takenFrom(due('date')),
      { id: 1, value: 'next Wednesday' },
      { id: 2, value: '2026-01-02T00:00:00.000Z' }
    )
    const back = await returningValues(app(COMPANY), app(COMPANY, due('long-text')), [line])
    expect(back.values[0]?.rows).toEqual([
      { id: 1, value: 'next Wednesday' },
      { id: 2, value: '2026-01-02' },
    ])
  })

  test('brings back what a line took, under the name the detail has once put back', async () => {
    const line = lineOf('a', takenFrom({ ...PHONE, name: 'mobile' }), ...TWO)
    const back = await returningValues(app(COMPANY), app(COMPANY, PHONE), [line])
    expect(back).toMatchObject({ missing: [], told: [] })
    expect(back.values).toMatchObject([{ line: 'a', column: 'phone', wasGone: true, rows: TWO }])
  })

  test('counts what no copy holds, adds the lines up, and knows no number it was not given', async () => {
    const then = app(PHONE, STAGE)
    const changedStage = { goes: false, count: 3 }
    const lines = [
      lineOf('a', takenFrom(STAGE, changedStage), { id: 1, value: 'Won', left: null }),
      lineOf('b', takenFrom(STAGE, changedStage)),
      lineOf('c', takenFrom(PHONE, { count: null })),
    ]
    const back = await returningValues(app(COMPANY), then, lines)
    expect(back.missing).toEqual([
      { what: 'stage of clients', count: 5 },
      { what: 'phone of clients', count: null },
    ])
    expect(back.told.map(({ line }) => line)).toEqual(['b', 'c'])
  })

  test('puts the last change’s values back first', async () => {
    const lines = [
      lineOf('a', takenFrom(STAGE, { goes: false }), { id: 1, value: 'Won', left: 'New' }),
      lineOf('b', takenFrom(STAGE), { id: 1, value: 'New' }),
    ]
    const back = await returningValues(app(COMPANY), app(STAGE), lines)
    expect(back.values.map(({ line }) => line)).toEqual(['b', 'a'])
  })

  test('names a detail the app gets back that no line speaks of, unless it fills itself', async () => {
    const then = app(COMPANY, PHONE, { id: 4, name: 'added', type: 'created-at' })
    const silent = { id: 'a', took: [], copies: async () => [] }
    const back = await returningValues(app(COMPANY), then, [silent])
    expect(back.missing).toEqual([{ what: 'phone of clients', count: null }])
    // A detail that held nothing says so itself.
    const empty = await returningValues(app(COMPANY), then, [
      lineOf('a', takenFrom(PHONE, { count: 0 })),
    ])
    expect(empty.missing).toEqual([])
  })

  test('leaves alone what the app put back has no place for', async () => {
    const line = lineOf('a', takenFrom(PHONE), ...TWO)
    const back = await returningValues(app(COMPANY), app(COMPANY), [line])
    expect(back).toEqual({ values: [], told: [], missing: [] })
  })

  test('never gives a detail the values of another one that took its number since', async () => {
    const budget = { id: 2, name: 'budget', type: 'single-line-text' }
    const lines = [
      lineOf('a', takenFrom(PHONE), ...TWO),
      lineOf('b', takenFrom(budget), { id: 1, value: '900' }),
    ]
    const back = await returningValues(app(COMPANY), app(COMPANY, PHONE), lines)
    expect(back.values.map(({ line }) => line)).toEqual(['a'])
    expect(back.missing).toEqual([])
  })

  test('writes and misses nothing of what the database is sure not to have let go', async () => {
    const narrower = { ...STAGE, options: ['New'] }
    for (const [was, now, goes] of [
      [PHONE, app(COMPANY), true],
      [STAGE, app(COMPANY, narrower), false],
    ] as const) {
      const line = lineOf('a', takenFrom(was, { goes, mark: '4' }), ...TWO)
      const back = await returningValues(now, app(COMPANY, was), [line], holding('4', COMPANY, was))
      expect(back).toMatchObject({ values: [], told: [{ line: 'a' }], missing: [] })
    }
    // A detail removed by hand, which no line speaks of, is there as well.
    const [now, then] = [app(COMPANY), app(COMPANY, PHONE)]
    expect((await returningValues(now, then, [], holding('4', COMPANY, PHONE))).missing).toEqual([])
  })

  test('fills only what is empty where the database holds the detail and may have let it go', async () => {
    const [now, then] = [app(COMPANY), app(COMPANY, PHONE)]
    for (const [mark, lastTaken] of [
      ['4', holding('6', COMPANY, PHONE)],
      ['4', holding(undefined, COMPANY, PHONE)],
      [undefined, holding(undefined, COMPANY, PHONE)],
      ['4', { kind: 'unread', versions: [] }],
    ] as const) {
      const line = lineOf('a', takenFrom(PHONE, { mark }), ...TWO)
      const back = await returningValues(now, then, [line], lastTaken)
      expect(back.values).toMatchObject([{ line: 'a', wasGone: false, rows: TWO }])
    }
    const line = lineOf('a', takenFrom(PHONE, { mark: '4' }), ...TWO)
    const gone = await returningValues(now, then, [line], holding('5', COMPANY))
    expect(gone.values).toMatchObject([{ line: 'a', wasGone: true, rows: TWO }])
  })

  test('brings back the nearest of a value the detail put back holds only in part, and says so', async () => {
    const line = lineOf(
      'a',
      takenFrom(price('decimal'), { count: 3 }),
      ...['2.5', 19.99, 4].map((value, index) => ({ id: index + 1, value }))
    )
    const back = await returningValues(app(COMPANY), app(COMPANY, price('integer')), [line])
    expect(back.values[0]?.rows.map(({ value }) => value)).toEqual(['3', '20', '4'])
    expect(back.missing).toMatchObject([
      { what: 'price of clients (in part)', count: 2, inPart: true },
    ])
    expect(back.missing.map(frenchOf)).toEqual(['price of clients (en partie)'])
  })

  test('counts as missing the values the detail put back cannot hold', async () => {
    const asText = { ...STAGE, type: 'single-line-text' }
    const line = lineOf('a', takenFrom(asText), { id: 1, value: 'won' }, { id: 2, value: 'Maybe' })
    const back = await returningValues(app(COMPANY), app(STAGE), [line])
    expect(back.values[0]).toMatchObject({ asText: true, rows: [{ id: 1, value: 'Won' }] })
    expect(back.missing).toEqual([{ what: 'stage of clients', count: 1 }])
  })
})
