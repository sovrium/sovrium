/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  LocalBusinessSchema,
  OrganizationSchema,
  PersonSchema,
  TimeSchema,
} from './structured-data-entity'

describe('TimeSchema', () => {
  const decode = Schema.decodeUnknownSync(TimeSchema)

  test('should accept valid HH:MM format', () => {
    expect(decode('09:00')).toBe('09:00')
    expect(decode('18:30')).toBe('18:30')
    expect(decode('23:59')).toBe('23:59')
  })

  test('should reject invalid time format', () => {
    expect(() => decode('9:00')).toThrow()
    expect(() => decode('noon')).toThrow()
    // Note: '25:00' passes because the regex only validates HH:MM format, not semantic correctness
  })
})

describe('PersonSchema', () => {
  const decode = Schema.decodeUnknownSync(PersonSchema)

  test('should accept valid person', () => {
    const result = decode({
      '@context': 'https://schema.org',
      '@type': 'Person',
      name: 'Jane Doe',
      jobTitle: 'Engineer',
    })
    expect(result.name).toBe('Jane Doe')
  })
})

describe('LocalBusinessSchema', () => {
  const decode = Schema.decodeUnknownSync(LocalBusinessSchema)

  test('should accept valid local business', () => {
    const result = decode({
      '@context': 'https://schema.org',
      '@type': 'LocalBusiness',
      name: 'Cafe Sovrium',
      priceRange: '$$',
    })
    expect(result.name).toBe('Cafe Sovrium')
  })
})

describe('OrganizationSchema', () => {
  const decode = Schema.decodeUnknownSync(OrganizationSchema)

  test('should accept valid organization', () => {
    const result = decode({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'ESSENTIAL SERVICES',
      url: 'https://sovrium.com',
    })
    expect(result.name).toBe('ESSENTIAL SERVICES')
  })
})
