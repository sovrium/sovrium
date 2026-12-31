/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormAvailabilitySchema } from './availability'

describe('FormAvailabilitySchema', () => {
  test('accepts empty availability (all unlimited)', () => {
    const result = Schema.decodeSync(FormAvailabilitySchema)({})
    expect(result.opensAt).toBeUndefined()
  })

  test('accepts opensAt only', () => {
    const result = Schema.decodeSync(FormAvailabilitySchema)({
      opensAt: '2026-05-01T00:00:00Z',
    })
    expect(result.opensAt).toBe('2026-05-01T00:00:00Z')
  })

  test('accepts closesAt only', () => {
    const result = Schema.decodeSync(FormAvailabilitySchema)({
      closesAt: '2026-12-31T23:59:59Z',
    })
    expect(result.closesAt).toBe('2026-12-31T23:59:59Z')
  })

  test('accepts maxSubmissions only', () => {
    const result = Schema.decodeSync(FormAvailabilitySchema)({
      maxSubmissions: 1000,
    })
    expect(result.maxSubmissions).toBe(1000)
  })

  test('accepts opensAt strictly before closesAt', () => {
    const result = Schema.decodeSync(FormAvailabilitySchema)({
      opensAt: '2026-05-01T00:00:00Z',
      closesAt: '2026-06-01T00:00:00Z',
    })
    expect(result.opensAt).toBe('2026-05-01T00:00:00Z')
  })

  test('rejects opensAt equal to closesAt', () => {
    expect(() =>
      Schema.decodeSync(FormAvailabilitySchema)({
        opensAt: '2026-05-01T00:00:00Z',
        closesAt: '2026-05-01T00:00:00Z',
      })
    ).toThrow(/strictly before/)
  })

  test('rejects opensAt after closesAt', () => {
    expect(() =>
      Schema.decodeSync(FormAvailabilitySchema)({
        opensAt: '2026-06-01T00:00:00Z',
        closesAt: '2026-05-01T00:00:00Z',
      })
    ).toThrow(/strictly before/)
  })

  test('rejects maxSubmissions of 0', () => {
    expect(() => Schema.decodeSync(FormAvailabilitySchema)({ maxSubmissions: 0 })).toThrow()
  })

  test('rejects negative maxSubmissions', () => {
    expect(() => Schema.decodeSync(FormAvailabilitySchema)({ maxSubmissions: -5 })).toThrow()
  })

  test('accepts one response per account or per browser', () => {
    for (const oneResponsePer of ['account', 'browser'] as const) {
      expect(Schema.decodeSync(FormAvailabilitySchema)({ oneResponsePer }).oneResponsePer).toBe(
        oneResponsePer
      )
    }
  })

  test('rejects an unknown oneResponsePer value', () => {
    expect(() =>
      Schema.decodeUnknownSync(FormAvailabilitySchema)({ oneResponsePer: 'ip-address' })
    ).toThrow()
  })

  test('accepts draft as a boolean', () => {
    expect(Schema.decodeSync(FormAvailabilitySchema)({ draft: true }).draft).toBe(true)
    expect(() => Schema.decodeUnknownSync(FormAvailabilitySchema)({ draft: 'yes' })).toThrow()
  })

  test('accepts a time limit in minutes or hours, from one minute to a day', () => {
    const decode = Schema.decodeUnknownSync(FormAvailabilitySchema)
    expect(decode({ timeLimit: '20m' }).timeLimit).toBe('20m')
    expect(decode({ timeLimit: '1m' }).timeLimit).toBe('1m')
    expect(decode({ timeLimit: '24h' }).timeLimit).toBe('24h')
  })

  test('refuses a time limit outside one minute to a day, or in another unit', () => {
    const decode = Schema.decodeUnknownSync(FormAvailabilitySchema)
    expect(() => decode({ timeLimit: '0m' })).toThrow(/from 1m to 24h/)
    expect(() => decode({ timeLimit: '25h' })).toThrow(/from 1m to 24h/)
    expect(() => decode({ timeLimit: '1441m' })).toThrow(/from 1m to 24h/)
    expect(() => decode({ timeLimit: '30s' })).toThrow()
    expect(() => decode({ timeLimit: '2d' })).toThrow()
  })
})
