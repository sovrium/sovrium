/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseSentryDsn } from './sentry-dsn'

describe('parseSentryDsn', () => {
  test('parses a standard DSN into key, host, project id and envelope endpoint', () => {
    const dsn = parseSentryDsn('https://abc123@monitor.example.com/42')
    expect(dsn.scheme).toBe('https')
    expect(dsn.publicKey).toBe('abc123')
    expect(dsn.host).toBe('monitor.example.com')
    expect(dsn.port).toBeUndefined()
    expect(dsn.projectId).toBe('42')
    expect(dsn.envelopeUrl).toBe('https://monitor.example.com/api/42/envelope/')
  })

  test('preserves an explicit port in the host and the envelope endpoint', () => {
    const dsn = parseSentryDsn('http://testkey@127.0.0.1:54321/1')
    expect(dsn.publicKey).toBe('testkey')
    expect(dsn.host).toBe('127.0.0.1')
    expect(dsn.port).toBe(54_321)
    expect(dsn.projectId).toBe('1')
    expect(dsn.envelopeUrl).toBe('http://127.0.0.1:54321/api/1/envelope/')
  })

  test('throws on a value that is not a URL at all', () => {
    expect(() => parseSentryDsn('not-a-valid-dsn')).toThrow(/Invalid Sentry DSN/)
  })

  test('throws when the public key is missing', () => {
    expect(() => parseSentryDsn('https://monitor.example.com/1')).toThrow(/Invalid Sentry DSN/)
  })

  test('throws when the project id is missing', () => {
    expect(() => parseSentryDsn('https://key@monitor.example.com')).toThrow(/Invalid Sentry DSN/)
  })

  test('throws on a non-http(s) scheme', () => {
    expect(() => parseSentryDsn('ftp://key@monitor.example.com/1')).toThrow(/Invalid Sentry DSN/)
  })
})
