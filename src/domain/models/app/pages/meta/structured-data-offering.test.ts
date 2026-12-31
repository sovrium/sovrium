/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { CurrencyCodeSchema, EducationEventSchema, ProductSchema } from './structured-data-offering'

describe('CurrencyCodeSchema', () => {
  const decode = Schema.decodeUnknownSync(CurrencyCodeSchema)

  test('should accept valid ISO 4217 codes', () => {
    expect(decode('USD')).toBe('USD')
    expect(decode('EUR')).toBe('EUR')
  })

  test('should reject invalid currency codes', () => {
    expect(() => decode('usd')).toThrow()
    expect(() => decode('US')).toThrow()
  })
})

describe('ProductSchema', () => {
  const decode = Schema.decodeUnknownSync(ProductSchema)

  test('should accept valid product', () => {
    const result = decode({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: 'Widget',
    })
    expect(result.name).toBe('Widget')
  })
})

describe('EducationEventSchema', () => {
  test('should accept a minimal education event', () => {
    const result = Schema.decodeSync(EducationEventSchema)({
      '@type': 'EducationEvent',
      name: 'Sovrium Builder — Configuration as Code',
      startDate: '2026-10-01T09:00:00Z',
    })
    expect(result.name).toBe('Sovrium Builder — Configuration as Code')
    expect(result.startDate).toBe('2026-10-01T09:00:00Z')
  })

  test('should accept an online attendance mode with an offer', () => {
    const result = Schema.decodeSync(EducationEventSchema)({
      '@type': 'EducationEvent',
      name: 'Self-hosting workshop',
      startDate: '2026-10-01T09:00:00Z',
      eventAttendanceMode: 'https://schema.org/OnlineEventAttendanceMode',
      offers: {
        '@type': 'Offer',
        price: '450.00',
        priceCurrency: 'EUR',
      },
    })
    expect(result.offers?.priceCurrency).toBe('EUR')
  })
})
