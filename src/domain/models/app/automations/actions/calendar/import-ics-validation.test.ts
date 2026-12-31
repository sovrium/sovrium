/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllCalendarImports } from './import-ics-validation'

const meetings = {
  name: 'meetings',
  fields: [
    { name: 'ics_uid', type: 'single-line-text' },
    { name: 'title', type: 'single-line-text' },
    { name: 'starts_at', type: 'datetime' },
  ],
  calendarFeed: { start: 'starts_at', title: 'title' },
}

const appWith = (
  props: Readonly<Record<string, unknown>>,
  tables: ReadonlyArray<Omit<typeof meetings, 'calendarFeed'> & Partial<typeof meetings>> = [
    meetings,
  ]
) => ({
  tables,
  automations: [
    {
      name: 'pull-bookings',
      actions: [
        {
          name: 'outer',
          type: 'loop',
          operator: 'each',
          props: {
            actions: [{ name: 'importBookings', type: 'calendar', operator: 'importIcs', props }],
          },
        },
      ],
    },
  ],
})

const base = { url: 'https://example.com/a.ics', table: 'meetings', matchField: 'ics_uid' }

describe('validateAllCalendarImports', () => {
  test('a step following the table feed is accepted', () => {
    expect(validateAllCalendarImports(appWith(base))).toBe(true)
  })

  test('no map and no calendarFeed is refused, naming the step', () => {
    const { calendarFeed: _feed, ...bare } = meetings
    expect(validateAllCalendarImports(appWith(base, [bare]))).toMatch(
      /importBookings.*map.*calendarFeed/s
    )
  })

  test('an unknown table, match field or mapped field is refused, naming it', () => {
    expect(validateAllCalendarImports(appWith({ ...base, table: 'nope' }))).toMatch(/'nope'/)
    expect(validateAllCalendarImports(appWith({ ...base, matchField: 'external_uid' }))).toMatch(
      /external_uid/
    )
    expect(validateAllCalendarImports(appWith({ ...base, map: { location: 'room' } }))).toMatch(
      /location.*'room'/
    )
  })

  test('a time mapped to a field that is not a date or datetime is refused', () => {
    expect(validateAllCalendarImports(appWith({ ...base, map: { start: 'title' } }))).toMatch(
      /start.*'title'.*date or datetime/
    )
  })

  test('an app without automations is accepted', () => {
    expect(validateAllCalendarImports({ tables: [meetings] })).toBe(true)
  })
})
