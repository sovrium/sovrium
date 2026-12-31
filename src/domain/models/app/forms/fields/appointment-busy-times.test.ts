/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { Schema } from 'effect'
import { AppointmentBusyTimesSchema } from './appointment-busy-times'

const decode = Schema.decodeUnknownSync(AppointmentBusyTimesSchema)
const decodeExit = Schema.decodeUnknownExit(AppointmentBusyTimesSchema)
const source = (name: string) => ({ name, url: '$env.WORK' })

describe('AppointmentBusyTimesSchema', () => {
  it('decodes two calendars with every optional key', () => {
    const busy = decode({
      sources: [
        { name: 'work', url: '$env.HOST_WORK_CALENDAR' },
        { name: 'personal', url: '$env.HOST_PERSONAL_CALENDAR' },
      ],
      whenUnavailable: 'open',
    })
    expect(busy.sources.map((source) => source.name)).toEqual(['work', 'personal'])
    expect(busy.whenUnavailable).toBe('open')
  })

  it('refuses no source, six sources and an unknown policy', () => {
    const cases = [
      { sources: [] },
      { sources: ['a', 'b', 'c', 'd', 'e', 'f'].map(source) },
      { sources: [source('work')], whenUnavailable: 'retry' },
    ]
    for (const busy of cases) expect(decodeExit(busy)._tag).toBe('Failure')
  })

  it('refuses a source name that is not lower-case letters, digits and hyphens', () => {
    for (const name of ['Work', '1work', 'work_calendar', '', 'a'.repeat(41)]) {
      expect(decodeExit({ sources: [{ name, url: '$env.WORK' }] })._tag).toBe('Failure')
    }
  })
})
