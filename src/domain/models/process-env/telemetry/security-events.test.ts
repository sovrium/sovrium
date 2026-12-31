/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SECURITY_EVENTS_OTLP_ENDPOINT_VAR,
  SECURITY_EVENTS_OTLP_HEADERS_VAR,
  SECURITY_EVENTS_SYSLOG_VAR,
  parseSecurityEventsConfig,
} from './security-events'

describe('parseSecurityEventsConfig', () => {
  test('sends nothing when no destination is set', () => {
    expect(parseSecurityEventsConfig({})).toEqual({ ok: true, syslog: undefined, otlp: undefined })
  })

  test('reads a syslog destination on each transport', () => {
    for (const transport of ['udp', 'tcp', 'tls'] as const) {
      const reading = parseSecurityEventsConfig({
        [SECURITY_EVENTS_SYSLOG_VAR]: `${transport}://siem.example:6514`,
      })
      expect(reading.ok && reading.syslog).toEqual({ transport, host: 'siem.example', port: 6514 })
    }
  })

  test('reads an OTLP endpoint as written, with its headers', () => {
    const reading = parseSecurityEventsConfig({
      [SECURITY_EVENTS_OTLP_ENDPOINT_VAR]: 'https://otel.example/v1/logs',
      [SECURITY_EVENTS_OTLP_HEADERS_VAR]: 'authorization=Bearer a=b, x-tenant=books',
    })
    expect(reading.ok && reading.otlp?.url.href).toBe('https://otel.example/v1/logs')
    expect(reading.ok && reading.otlp?.headers).toEqual({
      authorization: 'Bearer a=b',
      'x-tenant': 'books',
    })
  })

  test('refuses a syslog value it cannot read, naming the variable', () => {
    for (const value of [
      'siem.example:514',
      'http://siem.example:514',
      'tcp://siem.example',
      'udp://siem.example:99999',
    ]) {
      const reading = parseSecurityEventsConfig({ [SECURITY_EVENTS_SYSLOG_VAR]: value })
      expect(reading.ok).toBe(false)
      expect(!reading.ok && reading.refusal).toContain(SECURITY_EVENTS_SYSLOG_VAR)
    }
  })

  test('never quotes a header value or a password in a refusal', () => {
    const headers = parseSecurityEventsConfig({
      [SECURITY_EVENTS_OTLP_ENDPOINT_VAR]: 'https://otel.example/v1/logs',
      [SECURITY_EVENTS_OTLP_HEADERS_VAR]: 'authorization=Bearer s3cr3t,=orphan',
    })
    expect(!headers.ok && headers.refusal).toContain(SECURITY_EVENTS_OTLP_HEADERS_VAR)
    expect(!headers.ok && headers.refusal).not.toContain('s3cr3t')
    const url = parseSecurityEventsConfig({
      [SECURITY_EVENTS_SYSLOG_VAR]: 'tls://ops:hunter2@siem.example:6514',
    })
    expect(!url.ok && url.refusal).not.toContain('hunter2')
  })

  test('refuses an OTLP endpoint that is not an http URL', () => {
    const reading = parseSecurityEventsConfig({
      [SECURITY_EVENTS_OTLP_ENDPOINT_VAR]: 'grpc://otel.example:4317',
    })
    expect(!reading.ok && reading.refusal).toContain(SECURITY_EVENTS_OTLP_ENDPOINT_VAR)
  })
})
