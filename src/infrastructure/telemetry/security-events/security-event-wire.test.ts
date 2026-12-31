/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { securityEventOf } from './security-event'
import { octetCounted, otlpLogsBody, syslogMessage } from './security-event-wire'

const event = securityEventOf({
  name: 'auth.sign_in.failed',
  outcome: 'failure',
  email: 'paul@atelier-books.example',
  clientAddress: '127.0.0.1',
  userAgent: 'x'.repeat(400),
  at: new Date('2026-11-10T09:00:00.000Z'),
})

describe('security events on the wire', () => {
  test('an event keeps only its allow-listed fields, bounded', () => {
    const built = securityEventOf({
      name: 'auth.sign_in.failed',
      outcome: 'failure',
      ...({ password: 'secret', body: { token: 't' } } as object),
    })
    expect(Object.keys(built).toSorted()).toEqual(['name', 'outcome', 'time'])
    expect(event.userAgent).toHaveLength(256)
  })

  test('syslog: RFC 5424, authpriv warning for a failure, the event as message id', () => {
    const message = syslogMessage(event)
    expect(message.startsWith('<84>1 2026-11-10T09:00:00.000Z ')).toBe(true)
    expect(message).toContain(' sovrium ')
    expect(message).toContain(' auth.sign_in.failed [sovrium@32473 outcome="failure" ')
    expect(octetCounted('abc')).toBe('3 abc')
  })

  test('OTLP: one log record per event with its fields as attributes', () => {
    const body = JSON.parse(otlpLogsBody([event])) as {
      resourceLogs: Array<{ scopeLogs: Array<{ logRecords: Array<{ severityNumber: number }> }> }>
    }
    expect(body.resourceLogs[0]?.scopeLogs[0]?.logRecords[0]?.severityNumber).toBe(13)
    expect(otlpLogsBody([event])).toContain('paul@atelier-books.example')
  })
})

describe('a syslog value carries no control character', () => {
  test('CR, LF, NUL, DEL, C1 and the Unicode line separators are escaped, so one event is one message', () => {
    const typed = 'paul@atelier-books.example\r\n<85>1 forged\u0000\u007f\u0085\u2028\u2029'
    const message = syslogMessage(
      securityEventOf({ name: 'auth.sign_in.failed', outcome: 'failure', email: typed })
    )
    for (const control of ['\r', '\n', '\u0000', '\u007f', '\u0085', '\u2028', '\u2029']) {
      expect(message.includes(control), JSON.stringify(control)).toBe(false)
    }
    expect(message).toContain(String.raw`paul@atelier-books.example\u000d\u000a<85>1 forged\u0000`)
  })
})
