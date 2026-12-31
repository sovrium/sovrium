/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formattedDateDefaultOf,
  insertMomentDefaults,
  isMomentDefault,
  momentDefaultOf,
  withMomentDefaults,
} from './moment-default-service'

describe('momentDefaultOf', () => {
  test('reads every spelling of the moment of writing', () => {
    for (const spelling of ['now', '$now', 'NOW()', 'Now', 'CURRENT_TIMESTAMP', ' $now ']) {
      expect(momentDefaultOf(spelling)).toBe('now')
    }
  })

  test('reads every spelling of the day of writing', () => {
    for (const spelling of ['today', '$today', 'CURRENT_DATE', 'Today']) {
      expect(momentDefaultOf(spelling)).toBe('today')
    }
  })

  test('spells no moment for a date, other text or another type', () => {
    expect(momentDefaultOf('2026-11-17')).toBeUndefined()
    expect(momentDefaultOf('$nowhere')).toBeUndefined()
    expect(momentDefaultOf(42)).toBeUndefined()
  })
})

describe('isMomentDefault', () => {
  test('holds for a date or datetime field only', () => {
    expect(isMomentDefault('datetime', '$now')).toBe(true)
    expect(isMomentDefault('date', '$today')).toBe(true)
    expect(isMomentDefault('single-line-text', 'now')).toBe(false)
  })
})

describe('formattedDateDefaultOf', () => {
  test("reads a date default written in the field's format as the ISO date it names", () => {
    expect(formattedDateDefaultOf({ type: 'date', format: 'DD/MM/YYYY' }, '15/03/2026')).toBe(
      '2026-03-15'
    )
    expect(formattedDateDefaultOf({ type: 'date', dateFormat: 'US' }, '03/15/2026')).toBe(
      '2026-03-15'
    )
  })

  test('reads nothing without a pattern, from a value the pattern does not read, or off a date field', () => {
    expect(formattedDateDefaultOf({ type: 'date' }, '15/03/2026')).toBeUndefined()
    expect(
      formattedDateDefaultOf({ type: 'date', format: 'DD/MM/YYYY' }, 'tomorrow')
    ).toBeUndefined()
    expect(
      formattedDateDefaultOf({ type: 'single-line-text', format: 'DD/MM/YYYY' }, '15/03/2026')
    ).toBeUndefined()
  })
})

describe('formattedDateDefaultOf — a clock time in the field zone', () => {
  test("a datetime default with a time is read in the field's own timeZone", () => {
    expect(
      formattedDateDefaultOf(
        { type: 'datetime', format: 'dd/MM/yyyy HH:mm', timeZone: 'Europe/Paris' },
        '15/03/2026 09:30'
      )
    ).toBe('2026-03-15T08:30:00.000Z')
  })

  test('a date field, and a datetime whose zone is the reader own, are read in UTC', () => {
    expect(
      formattedDateDefaultOf(
        { type: 'date', format: 'DD/MM/YYYY', timeZone: 'Europe/Paris' },
        '15/03/2026'
      )
    ).toBe('2026-03-15')
    expect(
      formattedDateDefaultOf(
        { type: 'datetime', format: 'dd/MM/yyyy HH:mm', timeZone: 'local' },
        '15/03/2026 09:30'
      )
    ).toBe('2026-03-15T09:30:00.000Z')
  })
})

describe('withMomentDefaults', () => {
  // 22:30 UTC on 24 September: already 10:30 on the 25th in Auckland.
  const moment = { now: new Date('2026-09-24T22:30:00.000Z'), zone: 'Pacific/Auckland' }
  const fields = [
    { name: 'note', type: 'single-line-text' },
    { name: 'filed_on', type: 'date', default: 'today' },
    { name: 'review_on', type: 'date', default: 'now' },
    { name: 'paris_on', type: 'date', default: '$today', timeZone: 'Europe/Paris' },
    { name: 'logged_at', type: 'datetime', default: 'NOW()' },
    { name: 'opened_at', type: 'datetime', default: 'today' },
    { name: 'fixed_on', type: 'date', default: '2026-01-01' },
  ]

  test('a date left out takes the day of the moment in its zone, else the operator timezone', () => {
    expect(withMomentDefaults(fields, { note: 'Scaffold' }, moment)).toEqual({
      note: 'Scaffold',
      filed_on: '2026-09-25',
      review_on: '2026-09-25',
      paris_on: '2026-09-25',
      logged_at: '2026-09-24T22:30:00.000Z',
      // Midnight on the 25th in Auckland (UTC+12).
      opened_at: '2026-09-24T12:00:00.000Z',
    })
  })

  test('a value the write names is kept, null included, and nothing to fill keeps the input', () => {
    const named = {
      filed_on: '2026-01-02',
      review_on: null,
      paris_on: '2026-01-03',
      logged_at: '2026-01-04T00:00:00.000Z',
      opened_at: '2026-01-04T08:00:00.000Z',
    }
    expect(withMomentDefaults(fields, named, moment)).toBe(named)
    expect(withMomentDefaults(undefined, named, moment)).toBe(named)
  })

  test("a field's own zone holds whatever the operator timezone is", () => {
    const paris = withMomentDefaults(fields, {}, { ...moment, zone: 'UTC' })
    expect(paris['paris_on']).toBe('2026-09-25')
    expect(paris['filed_on']).toBe('2026-09-24')
  })

  test("a datetime defaulting to today starts at midnight in its own zone, else the operator's", () => {
    const zoned = [
      { name: 'opened_at', type: 'datetime', default: 'today' },
      { name: 'paris_at', type: 'datetime', default: '$today', timeZone: 'Europe/Paris' },
      { name: 'tokyo_at', type: 'datetime', default: 'CURRENT_DATE', timezone: 'Asia/Tokyo' },
      { name: 'local_at', type: 'datetime', default: 'today', timeZone: 'local' },
    ]
    expect(withMomentDefaults(zoned, {}, moment)).toEqual({
      opened_at: '2026-09-24T12:00:00.000Z',
      // 00:30 on the 25th in Paris: the 25th starts at 22:00 UTC on the 24th.
      paris_at: '2026-09-24T22:00:00.000Z',
      // 07:30 on the 25th in Tokyo: the 25th starts at 15:00 UTC on the 24th.
      tokyo_at: '2026-09-24T15:00:00.000Z',
      local_at: '2026-09-24T12:00:00.000Z',
    })
  })

  test('a day that skips its midnight starts at its first instant, 01:00', () => {
    // Santiago moves to summer time at midnight on 6 September 2026: that day
    // starts at 01:00 local, 04:00 UTC; the day before started at 00:00, 04:00 UTC.
    const santiago = [{ name: 'opened_at', type: 'datetime', default: 'today' }]
    const noon = { now: new Date('2026-09-06T16:00:00.000Z'), zone: 'America/Santiago' }
    expect(withMomentDefaults(santiago, {}, noon)['opened_at']).toBe('2026-09-06T04:00:00.000Z')
    const dayBefore = { ...noon, now: new Date('2026-09-05T16:00:00.000Z') }
    expect(withMomentDefaults(santiago, {}, dayBefore)['opened_at']).toBe(
      '2026-09-05T04:00:00.000Z'
    )
  })

  test('a day whose midnight comes twice starts at the first', () => {
    // Havana leaves summer time at 01:00 on 1 November 2026, back to 00:00:
    // the day's first midnight is 04:00 UTC, its second 05:00 UTC.
    const havana = [{ name: 'opened_at', type: 'datetime', default: 'today' }]
    const afterBoth = { now: new Date('2026-11-01T05:30:00.000Z'), zone: 'America/Havana' }
    expect(withMomentDefaults(havana, {}, afterBoth)['opened_at']).toBe('2026-11-01T04:00:00.000Z')
  })

  test('a zone the runtime does not know falls back to the operator timezone', () => {
    const unknown = [
      { name: 'opened_at', type: 'datetime', default: 'today', timeZone: 'Nope/Zone' },
    ]
    const auckland = { now: new Date('2026-09-24T10:00:00.000Z'), zone: 'Pacific/Auckland' }
    expect(withMomentDefaults(unknown, {}, auckland)['opened_at']).toBe('2026-09-23T12:00:00.000Z')
  })
})

describe('insertMomentDefaults', () => {
  // 22:30 UTC on 24 September: already 10:30 on the 25th in Auckland.
  const moment = { now: new Date('2026-09-24T22:30:00.000Z'), zone: 'Pacific/Auckland' }
  const fields = [
    { name: 'sku', type: 'single-line-text' },
    { name: 'filed_on', type: 'date', default: 'today' },
  ]
  const matched = { id: 7, sku: 'A-1', filed_on: '2026-01-02' }

  test('a row the upsert inserts takes the day of the moment in the operator timezone', () => {
    const row = { sku: 'A-1' }
    expect(insertMomentDefaults(fields, moment)(row, undefined)).toEqual({
      sku: 'A-1',
      filed_on: '2026-09-25',
    })
    expect(row).toEqual({ sku: 'A-1' })
  })

  test('a row the upsert updates is left as written, so the record keeps its day', () => {
    const row = { sku: 'A-1' }
    const written = insertMomentDefaults(fields, moment)(row, matched)
    expect(written).toBe(row)
    expect(written).not.toHaveProperty('filed_on')
  })

  test("a value the row names is kept on insert, and the upsert's own draft runs first", () => {
    const draft = insertMomentDefaults(fields, moment, (row, found) => ({
      ...row,
      drafted: found === undefined ? 'insert' : 'update',
    }))
    expect(draft({ sku: 'A-1', filed_on: null }, undefined)).toEqual({
      sku: 'A-1',
      filed_on: null,
      drafted: 'insert',
    })
    expect(draft({ sku: 'A-1' }, matched)).toEqual({ sku: 'A-1', drafted: 'update' })
  })
})
