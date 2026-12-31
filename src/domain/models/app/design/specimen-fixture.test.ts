/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SPECIMEN_ROW_COUNT, specimenRows, windowSpecimenRows } from './specimen-fixture'

/** A month with 31 days, so a row on day 28 plus its end offset stays inside it. */
const MARCH = new Date(Date.UTC(2026, 2, 15))

const rows = specimenRows(MARCH)

const columnOf = (field: string): readonly unknown[] => rows.map((row) => row[field])

describe('specimenRows', () => {
  test('keeps the three frozen rows at the head, field for field', () => {
    // Several catalogue specimens and their specs are pinned on these exact
    // values reaching the page, so growth is append-only AT THE HEAD. Asserting
    // the whole row rather than the id is the point: a seed edited in place
    // would keep the id and silently change what `table`, `gallery` and `list`
    // are documented as drawing.
    expect(rows.slice(0, 3).map((row) => row['id'])).toEqual([
      'specimen-1',
      'specimen-2',
      'specimen-3',
    ])
    expect(rows.slice(0, 3).map((row) => row['name'])).toEqual([
      'Ada Lovelace',
      'Grace Hopper',
      'Alan Turing',
    ])
    expect(rows.slice(0, 3).map((row) => row['role'])).toEqual([
      'Analyst',
      'Engineer',
      'Researcher',
    ])
    expect(rows.slice(0, 3).map((row) => row['status'])).toEqual(['Active', 'Active', 'Paused'])
    expect(rows.slice(0, 3).map((row) => row['priority'])).toEqual(['High', 'Medium', 'Low'])
    expect(rows.slice(0, 3).map((row) => row['amount'])).toEqual([1240.5, 87.25, 15_320])
    expect(rows.slice(0, 3).map((row) => row['active'])).toEqual([true, false, true])
    expect(rows.slice(0, 3).map((row) => row['startsAt'])).toEqual([
      '2026-03-04',
      '2026-03-11',
      '2026-03-18',
    ])
    expect(rows.slice(0, 3).map((row) => row['endsAt'])).toEqual([
      '2026-03-06',
      '2026-03-12',
      '2026-03-21',
    ])
  })

  test('pairs every seed with its own sentence', () => {
    // The two authored lists are row-aligned by convention and nothing else, so
    // this is the mechanism that buys back what a single row literal would have
    // given for free. A seed added without its sentence lands an empty
    // description on the last row and its neighbour's on every row after.
    expect(rows).toHaveLength(SPECIMEN_ROW_COUNT)
    expect(columnOf('description').filter((text) => text === '')).toHaveLength(0)
    expect(new Set(columnOf('description')).size).toBe(SPECIMEN_ROW_COUNT)
  })

  test('is deep enough for the pager the table board draws', () => {
    // Thirty rows make three pages (`1-10 of 30`). Shallower and the pager
    // documents itself rather than a pager.
    expect(SPECIMEN_ROW_COUNT).toBeGreaterThanOrEqual(30)
  })

  test('varies every column a specimen renders', () => {
    // The fixture's whole argument: a column that DROPPED its field must show
    // it. That only holds while no column is one repeated value, so each is
    // asserted on its own rather than on a spot check of one row.
    expect(new Set(columnOf('id')).size).toBe(SPECIMEN_ROW_COUNT)
    expect(new Set(columnOf('name')).size).toBe(SPECIMEN_ROW_COUNT)
    expect(new Set(columnOf('amount')).size).toBe(SPECIMEN_ROW_COUNT)
    expect(new Set(columnOf('share')).size).toBe(SPECIMEN_ROW_COUNT)
    expect(new Set(columnOf('views')).size).toBe(SPECIMEN_ROW_COUNT)
    expect(new Set(columnOf('size')).size).toBe(SPECIMEN_ROW_COUNT)
    expect(new Set(columnOf('recordNumber')).size).toBe(SPECIMEN_ROW_COUNT)
    expect(new Set(columnOf('priority')).size).toBeGreaterThanOrEqual(3)
    expect(new Set(columnOf('category')).size).toBeGreaterThanOrEqual(3)
    expect(new Set(columnOf('active'))).toEqual(new Set([true, false]))
    expect(new Set(columnOf('allDay'))).toEqual(new Set([true, false]))
    // `Active` specifically: `DRAWN_DATA_CONTENT.chart` is pinned on the chart
    // specimen drawing it.
    expect(new Set(columnOf('status'))).toEqual(new Set(['Active', 'Paused']))
  })

  test('does not let one column stand in for another', () => {
    // `category` is authored per row precisely so a kanban grouped by it and
    // one grouped by `priority` are not the same board drawn twice. Pairing the
    // two and counting says so without naming either sequence.
    const pairs = rows.map((row) => `${String(row['category'])}/${String(row['priority'])}`)
    expect(new Set(pairs).size).toBeGreaterThan(3)
  })

  test('carries the numeric and temporal shapes the boards format', () => {
    // Types, not rendered text: a `share` handed a string formats as nothing,
    // and a board drawing `40.3%` would be documenting a column the fixture
    // cannot fill.
    for (const row of rows) {
      expect(typeof row['amount']).toBe('number')
      expect(typeof row['share']).toBe('number')
      expect(typeof row['views']).toBe('number')
      expect(typeof row['size']).toBe('number')
      expect(typeof row['recordNumber']).toBe('number')
      expect(typeof row['active']).toBe('boolean')
      expect(typeof row['allDay']).toBe('boolean')
      expect(typeof row['category']).toBe('string')
      expect(typeof row['description']).toBe('string')
      expect(typeof row['scheduledAt']).toBe('string')
    }
    expect(Math.max(...rows.map((row) => Number(row['amount'])))).toBeGreaterThan(999)
  })

  test('places events at an hour, and only calls a midnight one all-day', () => {
    // A week view has nothing to place if every value falls on 00:00 — and an
    // all-day event that also claims an hour is a row no operator would write.
    const hours = rows.map((row) => new Date(String(row['scheduledAt'])).getUTCHours())
    expect(hours.some((hour) => hour !== 0)).toBe(true)
    for (const row of rows) {
      expect(row['allDay']).toBe(new Date(String(row['scheduledAt'])).getUTCHours() === 0)
    }
  })

  test('follows the month it is asked for', () => {
    // A literal date would document the calendar for one month and draw an
    // empty grid ever after.
    const july = specimenRows(new Date(Date.UTC(2027, 6, 1)))
    expect(july[0]?.['startsAt']).toBe('2027-07-04')
  })
})

describe('windowSpecimenRows', () => {
  test('serves the whole fixture when nothing bounds it', () => {
    const page = windowSpecimenRows({}, MARCH)
    expect(page.items).toHaveLength(SPECIMEN_ROW_COUNT)
    expect(page.total).toBe(SPECIMEN_ROW_COUNT)
  })

  test('reaches the empty state, with a tally that agrees with it', () => {
    // The contract that keeps the fixture on its own endpoint as well as behind
    // a bound table: a count above no rows is a page contradicting itself.
    const page = windowSpecimenRows({ cap: 0 }, MARCH)
    expect(page.items).toHaveLength(0)
    expect(page.total).toBe(0)
  })

  test('reports the whole fixture as the total of a page taken from it', () => {
    // Both halves of `1-10 of 30`. A `total` that collapsed to the page length
    // would leave a pager announcing one page and drawing three.
    const page = windowSpecimenRows({ page: 1, limit: 10 }, MARCH)
    expect(page.items).toHaveLength(10)
    expect(page.total).toBe(SPECIMEN_ROW_COUNT)
  })

  test('moves the window, rather than serving page one again', () => {
    // The failure a handler reading `limit` and ignoring `page` produces, and
    // one a length assertion cannot catch on its own.
    const first = windowSpecimenRows({ page: 1, limit: 10 }, MARCH)
    const third = windowSpecimenRows({ page: 3, limit: 10 }, MARCH)
    expect(third.items).toHaveLength(10)
    expect(third.items.map((row) => row['id'])).not.toEqual(first.items.map((row) => row['id']))
    expect(third.items[0]?.['id']).toBe('specimen-21')
  })

  test('caps BEFORE it windows', () => {
    // The order is the contract: five rows out of a capped fixture of ten,
    // never five out of thirty.
    const page = windowSpecimenRows({ cap: 10, page: 1, limit: 5 }, MARCH)
    expect(page.items).toHaveLength(5)
    expect(page.total).toBe(10)
  })

  test('runs off the end rather than wrapping', () => {
    // A page past the last row is empty, and the tally still describes the
    // fixture — a wrap would let a pager loop forever.
    const page = windowSpecimenRows({ page: 99, limit: 10 }, MARCH)
    expect(page.items).toHaveLength(0)
    expect(page.total).toBe(SPECIMEN_ROW_COUNT)
  })
})

describe('specimenRows places and nesting', () => {
  const rows = specimenRows(MARCH)

  test('places every row at its own lat,lng pin', () => {
    // GIVEN: the fixture  WHEN: locations are read  THEN: valid and distinct
    const places = rows.map((row) => String(row['location']))
    for (const place of places) {
      const [lat, lng] = place.split(',').map(Number)
      expect(Math.abs(lat ?? 999)).toBeLessThanOrEqual(90)
      expect(Math.abs(lng ?? 999)).toBeLessThanOrEqual(180)
    }
    expect(new Set(places).size).toBe(rows.length)
  })

  test('nests the rows into a loop-free forest three levels deep', () => {
    // GIVEN: the fixture
    // WHEN: each row's parent is followed to its root
    // THEN: every parent precedes its child, and the deepest row is on level 3
    const indexOf = new Map(rows.map((row, index) => [row['id'], index]))
    const depthOf = (index: number): number => {
      const parent = rows[index]?.['parentId']
      if (parent === undefined) return 1
      const parentIndex = indexOf.get(parent) ?? Number.NaN
      expect(parentIndex).toBeLessThan(index)
      return 1 + depthOf(parentIndex)
    }
    const depths = rows.map((_, index) => depthOf(index))
    expect(depths.filter((depth) => depth === 1)).toHaveLength(3)
    expect(Math.max(...depths)).toBe(3)
  })
})
