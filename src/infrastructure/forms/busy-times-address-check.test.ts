/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { busyTimesStartRefusal, refuseBusyTimesAddressesAtBoot } from './busy-times-address-check'
import type { App } from '@/domain/models/app'

const app = {
  name: 'atelier',
  env: [{ key: 'HOST_WORK_CALENDAR', required: false }],
  forms: [
    {
      name: 'consultation',
      submitTo: { table: 'bookings' },
      fields: [
        {
          kind: 'appointment',
          name: 'slot',
          busyTimes: { sources: [{ name: 'work', url: '$env.HOST_WORK_CALENDAR' }] },
        },
      ],
    },
  ],
} as unknown as App

const refusalFor = (value: string) => busyTimesStartRefusal(app, { HOST_WORK_CALENDAR: value })

describe('busyTimesStartRefusal', () => {
  test('a public https, http or webcal address starts', () => {
    for (const value of [
      'https://calendar.google.com/calendar/ical/x/private-1/basic.ics',
      'http://calendar.example.com/feed.ics',
      'webcal://p01-caldav.icloud.com/published/2/abc',
    ]) {
      expect(refusalFor(value), value).toBeUndefined()
    }
  })

  test('each address that is not allowed names its reason and the variable, never the value', () => {
    const cases: readonly (readonly [string, string])[] = [
      ['http://10.20.30.40/private-77aa/basic.ics', 'a private network address'],
      ['http://localhost:8443/private-77ab/basic.ics', 'this machine'],
      ['http://169.254.169.254/latest/meta-data/private-77ac', 'a link-local address'],
      ['ftp://calendar.example.com/private-77ad/basic.ics', 'not http, https or webcal'],
      [
        'https://camille:secret-77ae@calendar.example.com/basic.ics',
        'it carries a user name or password',
      ],
      ['my calendar', 'not an address'],
    ]
    for (const [value, reason] of cases) {
      const refusal = refusalFor(value)
      expect(refusal, value).toBe(
        `Form 'consultation': appointment question 'slot' reads busy source 'work' from HOST_WORK_CALENDAR, an address that is not allowed (${reason}); use the https address your calendar gives for its secret or public iCal feed`
      )
      expect(refusal).not.toContain(value)
    }
  })

  test('an empty variable is refused in its own words', () => {
    expect(refusalFor('')).toBe(
      "Form 'consultation': appointment question 'slot' reads busy source 'work' from HOST_WORK_CALENDAR, which is empty"
    )
    expect(busyTimesStartRefusal(app, {})).toContain('which is empty')
  })
})

describe('refuseBusyTimesAddressesAtBoot', () => {
  test('a serving boot with the variable unset refuses, naming the variable', () => {
    const exit = Effect.runSyncExit(refuseBusyTimesAddressesAtBoot(app, {}, {}))
    expect(Exit.isFailure(exit)).toBe(true)
    expect(String(Exit.isFailure(exit) ? exit.cause : '')).toContain(
      "reads busy source 'work' from HOST_WORK_CALENDAR, which is empty"
    )
  })

  test('a render-and-exit process reads no calendar and refuses nothing', () => {
    expect(
      Exit.isSuccess(
        Effect.runSyncExit(refuseBusyTimesAddressesAtBoot(app, { ephemeral: true }, {}))
      )
    ).toBe(true)
  })

  test('a serving boot with a public address starts', () => {
    const env = { HOST_WORK_CALENDAR: 'https://calendar.example.com/feed.ics' }
    expect(Exit.isSuccess(Effect.runSyncExit(refuseBusyTimesAddressesAtBoot(app, {}, env)))).toBe(
      true
    )
  })
})
