/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  eventRowValues,
  importSkipReason,
  resolveImportMap,
  rowHoldsValues,
} from './import-ics-service'
import type { IcsReadEvent } from '@/domain/kernel/format/icalendar-reader'

const table = {
  fields: [
    { name: 'ics_uid', type: 'single-line-text' },
    { name: 'title', type: 'single-line-text' },
    { name: 'starts_at', type: 'datetime' },
    { name: 'ends_at', type: 'datetime' },
    { name: 'first_day', type: 'date' },
    { name: 'last_day', type: 'date' },
    { name: 'notes', type: 'long-text' },
    { name: 'room', type: 'single-line-text' },
  ],
  calendarFeed: { start: 'starts_at', end: 'ends_at', title: 'title', description: 'notes' },
}

const timed: IcsReadEvent = {
  uid: 'a@example.com',
  summary: 'Kick-off',
  location: 'Studio B',
  start: { kind: 'date-time', epochMs: Date.UTC(2026, 10, 3, 23, 30), timeZone: 'Europe/Paris' },
  end: { kind: 'date-time', epochMs: Date.UTC(2026, 10, 4, 0, 30), timeZone: 'Europe/Paris' },
  recurring: false,
  overridesOccurrence: false,
}

const allDay: IcsReadEvent = {
  uid: 'offsite',
  summary: 'Offsite',
  start: { kind: 'date', date: '2026-12-16' },
  end: { kind: 'date', date: '2026-12-19' },
  recurring: false,
  overridesOccurrence: false,
}

describe('resolveImportMap', () => {
  test('reads the calendar feed backwards, the step map overriding and adding', () => {
    expect(resolveImportMap(table, undefined)).toEqual({
      summary: 'title',
      start: 'starts_at',
      end: 'ends_at',
      description: 'notes',
    })
    expect(resolveImportMap(table, { location: 'room', start: 'first_day' })).toEqual({
      summary: 'title',
      start: 'first_day',
      end: 'ends_at',
      description: 'notes',
      location: 'room',
    })
  })

  test('a table without a feed takes the step map alone', () => {
    expect(resolveImportMap({ fields: table.fields }, { summary: 'title' })).toEqual({
      summary: 'title',
    })
  })
})

describe('importSkipReason', () => {
  const map = resolveImportMap(table, undefined)
  test('no uid, an occurrence override, and a cancelled event without a status field', () => {
    expect(importSkipReason({ ...timed, uid: undefined }, map)).toBe('no-uid')
    expect(importSkipReason({ ...timed, overridesOccurrence: true }, map)).toBe(
      'occurrence-override'
    )
    expect(importSkipReason({ ...timed, status: 'CANCELLED' }, map)).toBe('cancelled')
    expect(importSkipReason({ ...timed, status: 'CANCELLED' }, { ...map, status: 'room' })).toBe(
      undefined
    )
    expect(importSkipReason({ ...timed, recurring: true }, map)).toBe(undefined)
  })
})

describe('eventRowValues', () => {
  test('a timed event to datetime fields, an absent property cleared', () => {
    expect(eventRowValues(timed, resolveImportMap(table, undefined), table)).toEqual({
      title: 'Kick-off',
      starts_at: '2026-11-03T23:30:00.000Z',
      ends_at: '2026-11-04T00:30:00.000Z',
      notes: undefined,
    })
  })

  test('a timed event to date fields keeps its own zone days', () => {
    const map = { start: 'first_day', end: 'last_day' }
    expect(eventRowValues(timed, map, table)).toEqual({
      first_day: '2026-11-04',
      last_day: '2026-11-04',
    })
  })

  test('an all-day event: last day on a date field, midnight UTC on a datetime field', () => {
    expect(eventRowValues(allDay, { start: 'first_day', end: 'last_day' }, table)).toEqual({
      first_day: '2026-12-16',
      last_day: '2026-12-18',
    })
    expect(eventRowValues(allDay, { start: 'starts_at' }, table)).toEqual({
      starts_at: '2026-12-16T00:00:00.000Z',
    })
  })
})

describe('rowHoldsValues', () => {
  const values = {
    title: 'Kick-off',
    starts_at: '2026-11-03T09:00:00.000Z',
    first_day: '2026-12-16',
    notes: undefined,
  }
  test('equal across Date objects, ISO strings and empty values', () => {
    expect(
      rowHoldsValues(
        {
          title: 'Kick-off',
          starts_at: new Date('2026-11-03T09:00:00Z'),
          first_day: new Date('2026-12-16T00:00:00Z'),
          notes: null,
        },
        values,
        table
      )
    ).toBe(true)
    expect(
      rowHoldsValues(
        {
          title: 'Kick-off',
          starts_at: '2026-11-03 09:00:00Z',
          first_day: '2026-12-16',
          notes: '',
        },
        values,
        table
      )
    ).toBe(true)
  })

  test('a changed value is not held', () => {
    expect(
      rowHoldsValues(
        {
          title: 'Kick-off (moved)',
          starts_at: '2026-11-03T09:00:00.000Z',
          first_day: '2026-12-16',
        },
        values,
        table
      )
    ).toBe(false)
  })
})
