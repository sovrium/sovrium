/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CalendarExportIcsActionSchema } from './export-ics'

const decode = Schema.decodeUnknownSync(CalendarExportIcsActionSchema)
const base = { name: 'invite', type: 'calendar', operator: 'exportIcs' } as const

describe('CalendarExportIcsActionSchema', () => {
  test('should accept an event built from the trigger record, every property templated', () => {
    const action = decode({
      ...base,
      props: {
        title: '{{trigger.record.name}}',
        start: '{{trigger.record.starts_at}}',
        end: '{{trigger.record.ends_at}}',
        location: '{{trigger.record.venue}}',
        description: 'Doors open 15 minutes before.',
        timezone: 'Europe/Paris',
        uid: 'meetup-{{trigger.record.id}}@events.example',
      },
    })
    expect(action.props.title).toBe('{{trigger.record.name}}')
    expect(action.props.timezone).toBe('Europe/Paris')
    expect(action.props.allDay).toBeUndefined()
  })

  test('should accept an all-day event with only a title and a start', () => {
    const action = decode({
      ...base,
      props: { title: 'Company offsite', start: '2026-12-03', allDay: true },
    })
    expect(action.props.allDay).toBe(true)
    expect(action.props.end).toBeUndefined()
  })

  test('should reject an event with no title or no start, and an empty one', () => {
    expect(() => decode({ ...base, props: { start: '2026-12-03' } })).toThrow()
    expect(() => decode({ ...base, props: { title: 'Offsite' } })).toThrow()
    expect(() => decode({ ...base, props: { title: '', start: '2026-12-03' } })).toThrow()
  })

  test('should refuse a key outside the documented ones, rather than ignore it', () => {
    expect(() =>
      decode(
        { ...base, props: { title: 'Offsite', start: '2026-12-03', attendees: ['a@b.c'] } },
        { onExcessProperty: 'error' }
      )
    ).toThrow()
  })
})
