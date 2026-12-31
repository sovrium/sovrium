/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  calendarFeedUid,
  rowToCalendarEvent,
  sessionMayHoldCalendarFeed,
} from './calendar-feed-service'
import type { App } from '@/domain/models/app'

const feed = {
  start: 'starts_at',
  end: 'ends_at',
  title: 'title',
  description: 'notes',
  location: 'room',
  url: 'join_link',
} as const

const row = (fields: Readonly<Record<string, unknown>>) => ({
  id: '41',
  fields,
  updatedAt: '2026-10-17T08:00:00.000Z',
})

const event = (
  fields: Readonly<Record<string, unknown>>,
  startKind: 'date' | 'datetime' = 'datetime'
) => rowToCalendarEvent({ row: row(fields), feed, startKind, tableName: 'meetings', host: 'h' })

describe('rowToCalendarEvent', () => {
  test('a row with no start is no event', () => {
    expect(event({ title: 'Undated', starts_at: null })).toBeUndefined()
  })

  test('a datetime row is a timed event with a stable UID and its stamp', () => {
    expect(
      event({
        title: 'Supplier call',
        starts_at: '2026-11-03T09:00:00.000Z',
        ends_at: '2026-11-03T09:45:00.000Z',
        notes: '',
      })
    ).toEqual({
      uid: 'meetings-41@h',
      stampMs: Date.UTC(2026, 9, 17, 8),
      start: { kind: 'date-time', epochMs: Date.UTC(2026, 10, 3, 9) },
      end: { kind: 'date-time', epochMs: Date.UTC(2026, 10, 3, 9, 45) },
      summary: 'Supplier call',
      description: undefined,
    })
  })

  test('an end before the start is dropped', () => {
    expect(
      event({ starts_at: '2026-11-03T09:00:00.000Z', ends_at: '2026-11-03T08:00:00.000Z' })?.end
    ).toBeUndefined()
  })

  test('a date row is all-day and ends the day after its last day, or after its start', () => {
    expect(event({ starts_at: '2026-12-21', ends_at: '2026-12-31' }, 'date')).toMatchObject({
      start: { kind: 'date', date: '2026-12-21' },
      end: { kind: 'date', date: '2027-01-01' },
    })
    expect(event({ starts_at: new Date(Date.UTC(2026, 10, 12)) }, 'date')?.end).toEqual({
      kind: 'date',
      date: '2026-11-13',
    })
  })

  test('a field absent from the row (unreadable) is absent from the event', () => {
    const only = event({ starts_at: '2026-11-03T09:00:00.000Z' })
    expect(only?.summary).toBeUndefined()
    expect(only?.description).toBeUndefined()
    expect(only?.location).toBeUndefined()
    expect(only?.url).toBeUndefined()
  })

  test('the place and the link are read from their fields', () => {
    expect(
      event({
        starts_at: '2026-11-03T09:00:00.000Z',
        room: 'Salle Rivoli',
        join_link: 'https://meet.example.com/q4',
      })
    ).toMatchObject({ location: 'Salle Rivoli', url: 'https://meet.example.com/q4' })
  })

  test('the UID names the table, the row and the host', () => {
    expect(calendarFeedUid('leave', '7', 'example.com')).toBe('leave-7@example.com')
  })
})

describe('rowToCalendarEvent through a lookup', () => {
  test('a start and title read as a one-element list are read as that element', () => {
    const read = event({ title: ['Config basics'], starts_at: ['2026-12-04T13:00:00.000Z'] })
    expect(read?.summary).toBe('Config basics')
    expect(read?.start).toEqual({ kind: 'date-time', epochMs: Date.UTC(2026, 11, 4, 13) })
  })

  test('a start read as an empty list, or a list of several, places no event', () => {
    expect(event({ title: 'Hidden', starts_at: [] })).toBeUndefined()
    expect(
      event({ title: 'Many', starts_at: ['2026-12-04T13:00:00.000Z', '2026-12-05T13:00:00.000Z'] })
    ).toBeUndefined()
  })

  test('a day start read as a one-element list is an all-day event', () => {
    expect(event({ title: 'Leave', starts_at: ['2026-11-09'] }, 'date')?.start).toEqual({
      kind: 'date',
      date: '2026-11-09',
    })
  })
})

const session = (role: string) => ({ userId: 'u1', role })

describe('sessionMayHoldCalendarFeed', () => {
  const app = {
    name: 'atelier',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'meetings',
        fields: [{ id: 1, name: 'starts_at', type: 'datetime' }],
        permissions: { read: ['admin', 'member'] },
        calendarFeed: { start: 'starts_at', title: 'starts_at' },
      },
      { id: 2, name: 'notes', fields: [], permissions: { read: ['admin', 'member'] } },
    ],
  } as unknown as App

  test('a signed-in reader of the table holds its feed', () => {
    expect(sessionMayHoldCalendarFeed(app, 'meetings', session('member'))).toBe(true)
  })

  test('a visitor holds none', () => {
    expect(sessionMayHoldCalendarFeed(app, 'meetings', undefined)).toBe(false)
  })

  test('a reader the table refuses holds none', () => {
    expect(sessionMayHoldCalendarFeed(app, 'meetings', session('viewer'))).toBe(false)
  })

  test('a table without a feed, or no table at all, offers none', () => {
    expect(sessionMayHoldCalendarFeed(app, 'notes', session('member'))).toBe(false)
    expect(sessionMayHoldCalendarFeed(app, 'missing', session('member'))).toBe(false)
  })
})
