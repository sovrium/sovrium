/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  busyAddressRefusal,
  busyEmptyRefusal,
  busyFailureLine,
  busyHostReason,
  busyReadAddress,
  busyReadLine,
  busyRefusalFailure,
  busySourceKey,
  busyVariableOf,
  busyWindowOf,
  BUSY_TIMES_REFRESH_MS,
  isCalendarType,
  opensACalendar,
} from './form-appointment-busy-service'
import { appointmentRulesOf } from './form-appointment-slot-service'
import type { AppointmentField } from './fields/appointment'

const field: AppointmentField = {
  kind: 'appointment',
  name: 'slot',
  bind: { start: 'starts_at', end: 'ends_at', seat: 'seat', status: 'status' },
  email: 'email',
  timezone: 'Europe/Paris',
  duration: '30m',
  weeklyHours: { monday: [{ from: '09:00', to: '12:00' }] },
  busyTimes: { sources: [{ name: 'work', url: '$env.HOST_WORK_CALENDAR' }] },
}

const label = { form: 'consultation', question: 'slot', source: 'work' }
const SECRET_ADDRESS = 'https://calendar.example.com/private-77aa/basic.ics'

describe('the answers that are a calendar', () => {
  test('a calendar type, plain text, an ics file, bytes, or no type', () => {
    for (const type of [
      'text/calendar; charset=utf-8',
      'text/plain',
      'application/ics',
      'application/octet-stream',
      null,
      '',
    ]) {
      expect(isCalendarType(type), String(type)).toBe(true)
    }
    for (const type of ['text/html; charset=utf-8', 'application/json']) {
      expect(isCalendarType(type), type).toBe(false)
    }
  })

  test('a body whose first non-blank line opens a calendar', () => {
    expect(opensACalendar(`${String.fromCharCode(0xfe_ff)}\r\n  \r\nBEGIN:VCALENDAR\r\n`)).toBe(
      true
    )
    expect(opensACalendar('Calendar moved. Ask Camille.')).toBe(false)
    expect(opensACalendar('<html>BEGIN:VCALENDAR</html>')).toBe(false)
  })
})

describe('the window and the copy', () => {
  test('from the start of yesterday in the host’s zone to the horizon and one more day', () => {
    const rules = appointmentRulesOf(field)!
    const now = Date.parse('2026-10-21T08:00:00Z')
    expect(busyWindowOf(rules, now)).toEqual({
      from: Date.parse('2026-10-19T22:00:00Z'),
      to: now + 61 * 86_400_000,
    })
  })

  test('a refresh of five minutes, and one per source key', () => {
    expect(BUSY_TIMES_REFRESH_MS).toBe(300_000)
    expect(busySourceKey(label, SECRET_ADDRESS)).not.toBe(
      busySourceKey({ ...label, source: 'personal' }, SECRET_ADDRESS)
    )
    // A source pointed at another calendar keeps no copy of the first, and the key holds no address.
    expect(busySourceKey(label, SECRET_ADDRESS)).not.toBe(
      busySourceKey(label, `${SECRET_ADDRESS}x`)
    )
    expect(busySourceKey(label, SECRET_ADDRESS)).not.toContain('private-77aa')
    expect(busySourceKey(label, SECRET_ADDRESS)).toBe(busySourceKey(label, SECRET_ADDRESS))
  })
})

describe('the server’s log lines', () => {
  test('a failed read names the form, the question, the source and why', () => {
    expect(busyFailureLine(label, { kind: 'not-a-calendar-type' }, { kind: 'closed' })).toBe(
      "[booking] Form 'consultation', appointment question 'slot': busy times from 'work' could not be read (not a calendar type); no time is offered until it is read."
    )
    expect(
      busyFailureLine(label, { kind: 'answered', status: 503 }, { kind: 'copy', minutes: 7 })
    ).toBe(
      "[booking] Form 'consultation', appointment question 'slot': busy times from 'work' could not be read (answered 503); using the copy read 7 minutes ago."
    )
    expect(busyFailureLine(label, { kind: 'too-large' }, { kind: 'ignored' })).toContain(
      '(larger than 5 MiB); its busy times are ignored.'
    )
  })

  test('a read again, with the repeating events read once', () => {
    expect(busyReadLine(label, { recovered: true, unreadRules: 0 })).toBe(
      "[booking] Form 'consultation', appointment question 'slot': busy times from 'work' are read again."
    )
    expect(busyReadLine(label, { recovered: false, unreadRules: 2 })).toContain(
      'are read; 2 repeating events read once.'
    )
  })

  test('no line holds an address or an event', () => {
    const lines = [
      busyFailureLine(label, { kind: 'address-refused' }, { kind: 'closed' }),
      busyReadLine(label, { recovered: true, unreadRules: 3 }),
      busyAddressRefusal(label, 'HOST_WORK_CALENDAR', 'a private network address'),
      busyEmptyRefusal(label, 'HOST_WORK_CALENDAR'),
    ].join('\n')
    for (const text of ['://', 'private-77aa', 'calendar.example.com', 'SUMMARY']) {
      expect(lines).not.toContain(text)
    }
  })
})

describe('the address a source is read from', () => {
  test('https and http as written, webcal read as https', () => {
    expect(busyReadAddress(SECRET_ADDRESS)).toEqual({ ok: true, url: SECRET_ADDRESS })
    expect(busyReadAddress('webcal://p01-caldav.icloud.com/published/2/abc')).toEqual({
      ok: true,
      url: 'https://p01-caldav.icloud.com/published/2/abc',
    })
  })

  test('each refusal reason', () => {
    expect(busyReadAddress('a calendar')).toEqual({ ok: false, reason: 'not an address' })
    expect(busyReadAddress('ftp://calendar.example.com/basic.ics')).toEqual({
      ok: false,
      reason: 'not http, https or webcal',
    })
    expect(busyReadAddress('https://camille:secret@calendar.example.com/basic.ics')).toEqual({
      ok: false,
      reason: 'it carries a user name or password',
    })
    expect(busyHostReason('private-host')).toBe('a private network address')
    expect(busyHostReason('localhost')).toBe('this machine')
    expect(busyHostReason('link-local')).toBe('a link-local address')
  })

  test('the refusals name the variable and never the address', () => {
    expect(busyAddressRefusal(label, 'HOST_WORK_CALENDAR', 'this machine')).toBe(
      "Form 'consultation': appointment question 'slot' reads busy source 'work' from HOST_WORK_CALENDAR, an address that is not allowed (this machine); use the https address your calendar gives for its secret or public iCal feed"
    )
    expect(busyEmptyRefusal(label, 'HOST_WORK_CALENDAR')).toBe(
      "Form 'consultation': appointment question 'slot' reads busy source 'work' from HOST_WORK_CALENDAR, which is empty"
    )
  })

  test('a url is exactly one $env.NAME', () => {
    expect(busyVariableOf('$env.HOST_WORK_CALENDAR')).toBe('HOST_WORK_CALENDAR')
    expect(busyVariableOf('https://x.example/$env.HOST_WORK_CALENDAR')).toBeUndefined()
    expect(busyVariableOf('$env.A $env.B')).toBeUndefined()
  })
})

describe('the audit’s corrections', () => {
  test('a user name or password behind webcal is refused, backslashes included', () => {
    for (const value of [
      'webcal://u:p@calendar.example.com/x.ics',
      'webcal:\\\\u:p@calendar.example.com/x.ics',
      'webcal:/\\u:p@calendar.example.com/x.ics',
    ]) {
      expect(busyReadAddress(value), value).toEqual({
        ok: false,
        reason: 'it carries a user name or password',
      })
    }
  })

  test('a name that does not resolve is unreachable; any other refusal is the guard’s', () => {
    expect(busyRefusalFailure('invalid_outbound_url_private-host (unresolvable)')).toEqual({
      kind: 'unreachable',
    })
    expect(busyRefusalFailure('invalid_outbound_url_private-host (resolved)')).toEqual({
      kind: 'address-refused',
    })
    expect(busyRefusalFailure('invalid_outbound_url_not-allowed-host')).toEqual({
      kind: 'address-refused',
    })
  })

  test('a read counts the events it could not read', () => {
    expect(busyReadLine(label, { recovered: false, unreadRules: 2, malformed: 3 })).toBe(
      "[booking] Form 'consultation', appointment question 'slot': busy times from 'work' are read; 2 repeating events read once; 3 events could not be read."
    )
  })
})
