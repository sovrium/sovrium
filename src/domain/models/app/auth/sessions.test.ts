/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AuthSessionsSchema, sessionDuration } from './sessions'

const decode = Schema.decodeUnknownSync(AuthSessionsSchema)

describe('AuthSessionsSchema', () => {
  test('accepts the three limits together', () => {
    expect(decode({ idleTimeout: '30m', absoluteTimeout: '12h', single: true })).toEqual({
      idleTimeout: '30m',
      absoluteTimeout: '12h',
      single: true,
    })
  })

  test('accepts each limit alone, and an empty block', () => {
    expect(decode({ idleTimeout: '5m' })).toEqual({ idleTimeout: '5m' })
    expect(decode({ absoluteTimeout: '7d' })).toEqual({ absoluteTimeout: '7d' })
    expect(decode({ single: false })).toEqual({ single: false })
    expect(decode({})).toEqual({})
  })

  test('refuses a duration that is not a whole number of minutes, hours or days', () => {
    for (const value of ['30', '30s', '1.5h', '0m', 'h', '30 m', '-5m']) {
      expect(() => decode({ idleTimeout: value })).toThrow(/not a duration/)
    }
  })

  test('refuses an idle timeout under 5 minutes and an absolute timeout under 15 minutes', () => {
    expect(() => decode({ idleTimeout: '4m' })).toThrow(/shorter than 5m/)
    expect(() => decode({ absoluteTimeout: '14m' })).toThrow(/shorter than 15m/)
    expect(decode({ absoluteTimeout: '15m' })).toEqual({ absoluteTimeout: '15m' })
  })

  test('refuses an absolute timeout that is not longer than the idle one', () => {
    expect(() => decode({ idleTimeout: '2h', absoluteTimeout: '120m' })).toThrow(
      /not longer than idleTimeout/
    )
    expect(() => decode({ idleTimeout: '1d', absoluteTimeout: '12h' })).toThrow(
      /not longer than idleTimeout/
    )
    expect(decode({ idleTimeout: '2h', absoluteTimeout: '121m' })).toEqual({
      idleTimeout: '2h',
      absoluteTimeout: '121m',
    })
  })
})

describe('sessionDuration', () => {
  const decodeAt = Schema.decodeUnknownSync(
    sessionDuration('auth.sso[].sessionLength', '15m', 'A session length.', '8h')
  )

  test('names the path it was built for, in both refusals', () => {
    expect(() => decodeAt('8 hours')).toThrow(/^.*auth\.sso\[\]\.sessionLength: "8 hours"/s)
    expect(() => decodeAt('14m')).toThrow(/shorter than 15m, the shortest sessionLength allowed/)
    expect(decodeAt('2d')).toBe('2d')
  })
})
