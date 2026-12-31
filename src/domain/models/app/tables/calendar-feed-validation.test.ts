/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  readCalendarFeedField,
  validateAllCalendarFeeds,
  validateCalendarFeed,
} from './calendar-feed-validation'

const fields = [
  { name: 'title', type: 'single-line-text' },
  { name: 'notes', type: 'long-text' },
  { name: 'starts_at', type: 'datetime' },
  { name: 'ends_at', type: 'datetime' },
  { name: 'first_day', type: 'date' },
  { name: 'last_day', type: 'date' },
  { name: 'attendees', type: 'integer' },
  { name: 'stage', type: 'single-select' },
  { name: 'join_link', type: 'url' },
]

describe('validateCalendarFeed', () => {
  test('accepts a table without a feed', () => {
    expect(validateCalendarFeed({ fields })).toBeUndefined()
  })

  test('accepts a datetime range with a title and notes', () => {
    const calendarFeed = {
      start: 'starts_at',
      end: 'ends_at',
      title: 'title',
      description: 'notes',
    }
    expect(validateCalendarFeed({ fields, calendarFeed })).toBeUndefined()
  })

  test('accepts a day range titled by a single-select', () => {
    const calendarFeed = { start: 'first_day', end: 'last_day', title: 'stage' }
    expect(validateCalendarFeed({ fields, calendarFeed })).toBeUndefined()
  })

  test('refuses a start the table does not have', () => {
    const error = validateCalendarFeed({
      fields,
      calendarFeed: { start: 'begins', title: 'title' },
    })
    expect(error?.message).toContain("'begins' names no field")
    expect(error?.path).toEqual(['calendarFeed', 'start'])
  })

  test('refuses a start that is not a date or a datetime', () => {
    const error = validateCalendarFeed({ fields, calendarFeed: { start: 'title', title: 'title' } })
    expect(error?.message).toContain('single-line-text field')
    expect(error?.path).toEqual(['calendarFeed', 'start'])
  })

  test('refuses a title that is not text-like', () => {
    const error = validateCalendarFeed({
      fields,
      calendarFeed: { start: 'starts_at', title: 'attendees' },
    })
    expect(error?.message).toContain('integer field')
    expect(error?.path).toEqual(['calendarFeed', 'title'])
  })

  test('refuses a description the table does not have', () => {
    const error = validateCalendarFeed({
      fields,
      calendarFeed: { start: 'starts_at', title: 'title', description: 'agenda' },
    })
    expect(error?.path).toEqual(['calendarFeed', 'description'])
  })

  test('accepts a place read from text and a link read from a url field', () => {
    const calendarFeed = { start: 'starts_at', title: 'title', location: 'stage', url: 'join_link' }
    expect(validateCalendarFeed({ fields, calendarFeed })).toBeUndefined()
  })

  test('refuses a location that is not text-like', () => {
    const error = validateCalendarFeed({
      fields,
      calendarFeed: { start: 'starts_at', title: 'title', location: 'attendees' },
    })
    expect(error?.message).toContain("calendarFeed.location 'attendees' is a integer field")
    expect(error?.path).toEqual(['calendarFeed', 'location'])
  })

  test('refuses a url read from a field that is not a url field', () => {
    const error = validateCalendarFeed({
      fields,
      calendarFeed: { start: 'starts_at', title: 'title', url: 'title' },
    })
    expect(error?.message).toBe(
      "calendarFeed.url 'title' is a single-line-text field; an event's url is read from a url field"
    )
    expect(error?.path).toEqual(['calendarFeed', 'url'])
  })

  test('refuses an end of another type than the start', () => {
    const error = validateCalendarFeed({
      fields,
      calendarFeed: { start: 'starts_at', end: 'last_day', title: 'title' },
    })
    expect(error?.message).toContain('same type')
    expect(error?.path).toEqual(['calendarFeed', 'end'])
  })
})

/** Lives and the registrations pointing at them, each side reading the other. */
const studio = (
  lives: Record<string, string> | undefined,
  registrations: Record<string, string>
) => ({
  tables: [
    {
      name: 'lives',
      fields: [
        { name: 'title', type: 'single-line-text' },
        { name: 'starts_at', type: 'datetime' },
        { name: 'first_day', type: 'date' },
        {
          name: 'registrations',
          type: 'relationship',
          relatedTable: 'registrations',
          relationType: 'one-to-many',
        },
        {
          name: 'attendee_signups',
          type: 'lookup',
          relationshipField: 'registrations',
          relatedField: 'signed_up_at',
        },
      ],
      ...(lives === undefined ? {} : { calendarFeed: lives as { start: string; title: string } }),
    },
    {
      name: 'registrations',
      fields: [
        { name: 'live', type: 'relationship', relatedTable: 'lives', relationType: 'many-to-one' },
        {
          name: 'live_starts',
          type: 'lookup',
          relationshipField: 'live',
          relatedField: 'starts_at',
        },
        { name: 'live_day', type: 'lookup', relationshipField: 'live', relatedField: 'first_day' },
        { name: 'live_title', type: 'lookup', relationshipField: 'live', relatedField: 'title' },
        { name: 'signed_up_at', type: 'datetime' },
      ],
      calendarFeed: registrations as { start: string; title: string },
    },
  ],
})

describe('validateCalendarFeed on a lookup', () => {
  test('leaves a lookup to the check that sees every table', () => {
    const [, registrations] = studio(undefined, {
      start: 'live_starts',
      title: 'live_title',
    }).tables
    expect(validateCalendarFeed(registrations!)).toBeUndefined()
  })
})

describe('readCalendarFeedField', () => {
  const { tables } = studio(undefined, { start: 'live_starts', title: 'live' })

  test('follows a lookup through a many-to-one link to the field it reads', () => {
    const reading = readCalendarFeedField(tables, 'registrations', 'live_starts')
    expect(reading.kind === 'field' && reading.field.name).toBe('starts_at')
    expect(reading.kind === 'field' && reading.direct).toBe(false)
  })

  test('a lookup through a one-to-many link holds several values', () => {
    expect(readCalendarFeedField(tables, 'lives', 'attendee_signups').kind).toBe('several')
  })

  test('a name the table lacks is missing', () => {
    expect(readCalendarFeedField(tables, 'registrations', 'begins').kind).toBe('missing')
  })
})

describe('validateAllCalendarFeeds', () => {
  test('accepts a start read through a lookup and a title read from a relationship', () => {
    expect(
      validateAllCalendarFeeds(studio(undefined, { start: 'live_starts', title: 'live' }))
    ).toBe(true)
  })

  test('accepts a title read through a lookup of a text field', () => {
    const app = studio(undefined, { start: 'signed_up_at', title: 'live_title' })
    expect(validateAllCalendarFeeds(app)).toBe(true)
  })

  test('refuses a start read through a lookup that holds several values, naming the key', () => {
    const verdict = validateAllCalendarFeeds(
      studio({ start: 'attendee_signups', title: 'title' }, { start: 'live_starts', title: 'live' })
    )
    expect(verdict).toContain("Table 'lives': calendarFeed.start 'attendee_signups'")
    expect(verdict).toContain('one-to-many')
  })

  test('refuses an end read through a lookup of another kind than the start', () => {
    const verdict = validateAllCalendarFeeds(
      studio(undefined, { start: 'live_starts', end: 'live_day', title: 'live' })
    )
    expect(verdict).toContain('same type')
  })

  test('refuses a start read through a lookup of a text field', () => {
    const verdict = validateAllCalendarFeeds(
      studio(undefined, { start: 'live_title', title: 'live' })
    )
    expect(verdict).toContain("calendarFeed.start 'live_title' is a single-line-text field")
  })

  test('refuses a relationship as anything but the title', () => {
    const verdict = validateAllCalendarFeeds(
      studio(undefined, { start: 'live_starts', title: 'live_title', description: 'live' })
    )
    expect(verdict).toContain("calendarFeed.description 'live' is a relationship field")
  })
})
