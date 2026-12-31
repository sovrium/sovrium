/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatFieldForDisplay } from './display-formatter-service'
import type { App } from '@/domain/models/app'

const app = {
  name: 'clock',
  tables: [
    {
      id: 1,
      name: 'events',
      fields: [
        { id: 1, name: 'starts', type: 'datetime' },
        { id: 2, name: 'paris_starts', type: 'datetime', timeZone: 'Europe/Paris' },
        { id: 3, name: 'local_starts', type: 'datetime', timeZone: 'local' },
        { id: 4, name: 'price', type: 'currency', currency: 'EUR' },
        { id: 5, name: 'title', type: 'single-line-text' },
        { id: 6, name: 'deleted', type: 'deleted-at', dateFormat: 'ISO', timeZone: 'Europe/Paris' },
        { id: 7, name: 'due', type: 'date' },
        { id: 8, name: 'opens', type: 'time' },
      ],
    },
  ],
} as unknown as App

// 2026-01-15T12:30:00Z — 13:30 in Paris (CET), 07:30 in New York (EST).
const INSTANT = '2026-01-15T12:30:00.000Z'

const format = (fieldName: string, extra: { readonly timezoneOverride?: string } = {}) =>
  formatFieldForDisplay({
    fieldName,
    value: INSTANT,
    app,
    tableName: 'events',
    operatorTimezone: 'America/New_York',
    ...extra,
  })

describe('formatFieldForDisplay — the zone a date renders in', () => {
  test('a field naming no zone renders in the operator timezone the caller hands in', () => {
    expect(format('starts')).toEqual({
      displayValue: '1/15/2026 7:30',
      displayTimezone: 'America/New_York',
    })
  })

  test("the field's own zone wins over the operator timezone", () => {
    expect(format('paris_starts')?.displayTimezone).toBe('Europe/Paris')
    expect(format('paris_starts')?.displayValue).toBe('1/15/2026 13:30')
  })

  test('a date is a day, in no zone: its answer names none, while a datetime names its own', () => {
    const due = formatFieldForDisplay({
      fieldName: 'due',
      value: '2026-01-15',
      app,
      tableName: 'events',
      operatorTimezone: 'Europe/Paris',
    })
    expect(due?.displayValue).toContain('15')
    expect(due).not.toHaveProperty('displayTimezone')
    expect(format('starts')).toHaveProperty('displayTimezone', 'America/New_York')
  })

  test('a date declaring its own zone shows its stored day and names no zone at all', () => {
    const zonedApp = {
      name: 'visits',
      tables: [
        {
          id: 1,
          name: 'visits',
          fields: [{ id: 1, name: 'visited_on', type: 'date', timeZone: 'America/Los_Angeles' }],
        },
      ],
    } as unknown as App
    const visited = formatFieldForDisplay({
      fieldName: 'visited_on',
      value: '2025-06-15',
      app: zonedApp,
      tableName: 'visits',
      operatorTimezone: 'Europe/Paris',
    })
    expect(visited?.displayValue).toMatch(/\b15\b/)
    expect(visited).not.toHaveProperty('timezone')
    expect(visited).not.toHaveProperty('displayTimezone')
  })

  test('a `local` field renders server-side in the operator timezone (the server has no client zone)', () => {
    expect(format('local_starts')?.displayTimezone).toBe('America/New_York')
  })

  test("the request's override wins over both", () => {
    expect(format('paris_starts', { timezoneOverride: 'UTC' })?.displayValue).toBe(
      '1/15/2026 12:30'
    )
  })
})

describe('formatFieldForDisplay — the stamps the engine writes', () => {
  test('a stamp renders its date and time with its own options, as a datetime does', () => {
    expect(format('deleted')).toEqual({
      displayValue: '2026-01-15 13:30',
      timezone: 'Europe/Paris',
      displayTimezone: 'Europe/Paris',
    })
  })
})

describe('formatFieldForDisplay — everything else', () => {
  test('a field type with no display rule answers undefined', () => {
    expect(format('title')).toBeUndefined()
  })

  test('an unknown table or field answers undefined', () => {
    expect(format('missing')).toBeUndefined()
    expect(
      formatFieldForDisplay({
        fieldName: 'starts',
        value: INSTANT,
        app,
        tableName: 'nowhere',
        operatorTimezone: 'UTC',
      })
    ).toBeUndefined()
  })

  test('a currency field renders in its declared currency', () => {
    expect(
      formatFieldForDisplay({
        fieldName: 'price',
        value: 12.5,
        app,
        tableName: 'events',
        operatorTimezone: 'UTC',
      })?.displayValue
    ).toContain('€')
  })
})

const display = (fieldName: string, value: unknown) =>
  formatFieldForDisplay({ fieldName, value, app, tableName: 'events', operatorTimezone: 'UTC' })

describe('formatFieldForDisplay — a date with no value', () => {
  test.each([
    ['null', null],
    ['absent', undefined],
    ['empty text', ''],
    ['text that is not a date', 'not a date'],
    ['a number', 1_700_000_000],
  ])('a date of %s has no display form', (_label, value) => {
    expect(display('due', value)).toBeUndefined()
  })

  test.each(['UTC', 'America/Los_Angeles', 'Pacific/Auckland'])(
    'a stored day displays as itself in %s, read as text or as its UTC midnight',
    (operatorTimezone) => {
      for (const value of ['2026-12-10', new Date('2026-12-10T00:00:00.000Z')]) {
        expect(
          formatFieldForDisplay({
            fieldName: 'due',
            value,
            app,
            tableName: 'events',
            operatorTimezone,
          })?.displayValue
        ).toBe('12/10/2026')
      }
    }
  )

  test('a date with a value displays its day', () => {
    expect(display('due', '2026-10-02')).toMatchObject({ displayValue: '10/2/2026' })
  })

  test('a moment or a time with no value has no display form', () => {
    expect(display('starts', null)).toBeUndefined()
    expect(display('opens', null)).toBeUndefined()
  })
})
