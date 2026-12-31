/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formatCompactCurrency } from './compact-currency'

describe('formatCompactCurrency', () => {
  test('writes a chart tick in compact euros in English', () => {
    expect(formatCompactCurrency(3500, { currency: 'EUR', precision: 2 }, 'en-US')).toBe('€3.5K')
    expect(formatCompactCurrency(500, { currency: 'EUR', precision: 2 }, 'en-US')).toBe('€500')
    expect(formatCompactCurrency(10_000, { currency: 'EUR', precision: 0 }, 'en-US')).toBe('€10K')
  })

  test('follows the French compact notation', () => {
    expect(formatCompactCurrency(3500, { currency: 'EUR' }, 'fr-FR')).toMatch(/^3,5\s?k\s?€$/)
  })

  test('falls back to the full amount for a code Intl rejects', () => {
    expect(formatCompactCurrency(3500, { currency: 'NOT-A-CODE' }, 'en-US')).toContain('3,500')
  })
})
