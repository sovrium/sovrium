/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { Schema } from 'effect'
import { AppointmentFieldSchema, appointmentDurationMinutes } from './appointment'

const decode = Schema.decodeUnknownSync(AppointmentFieldSchema)

const minimal = {
  kind: 'appointment',
  name: 'slot',
  bind: { start: 'starts_at', end: 'ends_at', seat: 'seat', status: 'status' },
  email: 'email',
  timezone: 'Europe/Paris',
  duration: '30m',
  weeklyHours: { monday: [{ from: '09:00', to: '12:00' }] },
}

describe('AppointmentFieldSchema', () => {
  it('decodes a minimal appointment question', () => {
    const field = decode(minimal)
    expect(field.kind).toBe('appointment')
    expect(field.timezone).toBe('Europe/Paris')
    expect(field.weeklyHours.monday).toEqual([{ from: '09:00', to: '12:00' }])
  })

  it('decodes the busy times of the host’s calendars', () => {
    const field = decode({
      ...minimal,
      busyTimes: { sources: [{ name: 'work', url: '$env.HOST_WORK_CALENDAR' }] },
    })
    expect(field.busyTimes?.sources).toEqual([{ name: 'work', url: '$env.HOST_WORK_CALENDAR' }])
  })

  it('decodes every optional key at its bounds', () => {
    const field = decode({
      ...minimal,
      interval: '24h',
      bufferBefore: '4h',
      bufferAfter: '0m',
      minimumNotice: '90d',
      horizon: '365d',
      capacity: 50,
      dateOverrides: [
        { date: '2026-12-24', hours: [{ from: '09:00', to: '24:00' }] },
        { date: '2026-12-25', hours: [] },
      ],
      manage: { cancel: true, reschedule: false, until: '24h' },
      bind: { ...minimal.bind, timezone: 'visitor_timezone' },
    })
    expect(field.capacity).toBe(50)
    expect(field.dateOverrides).toHaveLength(2)
    expect(field.manage?.reschedule).toBe(false)
  })

  it.each(['Mars/Olympus', 'Paris', 'europe/nowhere'])('refuses the time zone %s', (timezone) => {
    expect(() => decode({ ...minimal, timezone })).toThrow(/is not a time zone/)
  })

  it.each([
    ['4m', /outside 5 to 720 minutes/],
    ['13h', /outside 5 to 720 minutes/],
    ['32m', /not a whole number of five minutes/],
    ['half an hour', /A duration is a whole number/],
  ])('refuses the slot duration %s', (duration, message) => {
    expect(() => decode({ ...minimal, duration })).toThrow(message)
  })

  it.each([0, 51, 1.5])('refuses a capacity of %s', (capacity) => {
    expect(() => decode({ ...minimal, capacity })).toThrow()
  })

  it.each(['12h', '366d'])('refuses a horizon of %s', (horizon) => {
    expect(() => decode({ ...minimal, horizon })).toThrow(/outside 1440 to 525600 minutes/)
  })

  it.each(['09:07', '25:00', '9:00', '24:05'])('refuses the window start %s', (from) => {
    expect(() => decode({ ...minimal, weeklyHours: { monday: [{ from, to: '23:00' }] } })).toThrow()
  })

  it('refuses a stretch that ends before it starts', () => {
    expect(() =>
      decode({ ...minimal, weeklyHours: { monday: [{ from: '12:00', to: '09:00' }] } })
    ).toThrow(/must end after it starts/)
  })

  it('refuses two overlapping stretches of one day', () => {
    expect(() =>
      decode({
        ...minimal,
        weeklyHours: {
          monday: [
            { from: '09:00', to: '12:00' },
            { from: '11:30', to: '14:00' },
          ],
        },
      })
    ).toThrow(/overlap/)
  })

  it('accepts two stretches that touch', () => {
    const field = decode({
      ...minimal,
      weeklyHours: {
        monday: [
          { from: '14:00', to: '17:00' },
          { from: '09:00', to: '14:00' },
        ],
      },
    })
    expect(field.weeklyHours.monday).toHaveLength(2)
  })

  it('refuses a seventh stretch in one day', () => {
    const hours = ['08', '10', '12', '14', '16', '18', '20'].map((hour) => ({
      from: `${hour}:00`,
      to: `${hour}:30`,
    }))
    expect(() => decode({ ...minimal, weeklyHours: { monday: hours } })).toThrow()
  })

  it('refuses a date overridden twice', () => {
    expect(() =>
      decode({
        ...minimal,
        dateOverrides: [
          { date: '2026-12-24', hours: [] },
          { date: '2026-12-24', hours: [{ from: '09:00', to: '10:00' }] },
        ],
      })
    ).toThrow(/overridden twice/)
  })

  it('refuses a date that is not a calendar date', () => {
    expect(() =>
      decode({ ...minimal, dateOverrides: [{ date: '2026-13-01', hours: [] }] })
    ).toThrow()
  })
})

describe('appointmentDurationMinutes', () => {
  it.each([
    ['30m', 30],
    ['4h', 240],
    ['60d', 86_400],
    ['0m', 0],
  ])('reads %s as %d minutes', (value, minutes) => {
    expect(appointmentDurationMinutes(value)).toBe(minutes)
  })

  it('reads a malformed duration as NaN', () => {
    expect(appointmentDurationMinutes('1w')).toBeNaN()
  })
})
