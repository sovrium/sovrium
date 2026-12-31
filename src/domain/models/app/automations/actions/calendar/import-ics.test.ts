/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CalendarImportIcsActionSchema } from './import-ics'

const decode = Schema.decodeUnknownSync(CalendarImportIcsActionSchema)

describe('CalendarImportIcsActionSchema', () => {
  test('accepts a feed, a table and a match field', () => {
    const result = decode({
      name: 'pullBookings',
      type: 'calendar',
      operator: 'importIcs',
      props: { url: '$env.PROTON_ICS_URL', table: 'meetings', matchField: 'ics_uid' },
    })
    expect(result.props.matchField).toBe('ics_uid')
    expect(result.props.map).toBeUndefined()
  })

  test('accepts a map from event properties to fields', () => {
    const result = decode({
      name: 'pullBookings',
      type: 'calendar',
      operator: 'importIcs',
      props: {
        url: 'https://calendar.example.com/team.ics',
        table: 'meetings',
        matchField: 'ics_uid',
        map: { summary: 'title', start: 'starts_at', end: 'ends_at', location: 'room' },
      },
    })
    expect(result.props.map?.location).toBe('room')
  })

  test('refuses a step without a table or a match field', () => {
    const base = { name: 'pullBookings', type: 'calendar', operator: 'importIcs' }
    expect(() =>
      decode({ ...base, props: { url: 'https://x.test/a.ics', table: 'meetings' } })
    ).toThrow()
    expect(() =>
      decode({ ...base, props: { url: 'https://x.test/a.ics', matchField: 'ics_uid' } })
    ).toThrow()
  })

  test('refuses an empty field name in the map', () => {
    expect(() =>
      decode({
        name: 'pullBookings',
        type: 'calendar',
        operator: 'importIcs',
        props: {
          url: 'https://x.test/a.ics',
          table: 'meetings',
          matchField: 'ics_uid',
          map: { summary: '' },
        },
      })
    ).toThrow()
  })
})
