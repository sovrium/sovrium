/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERNAL_ID, RECORD_ID } from './internal-reference'

describe('INTERNAL_ID', () => {
  test.each([
    'DEC-012',
    ['GD', '004'].join('-'),
    'ADR-035',
    'US-TABLES-VIEWS',
    'APP-PAGES-SEO-001',
  ])('%s is an internal id', (id) => {
    expect(INTERNAL_ID.test(`See ${id} for why.`)).toBe(true)
  })

  test.each(['0.47.1', 'X-Sovrium-Config', 'ECO_DESIGN_LAYER', 'ADR-35', 'UTF-8'])(
    '%s is not',
    (text) => {
      expect(INTERNAL_ID.test(text)).toBe(false)
    }
  )
})

describe('RECORD_ID', () => {
  test('is INTERNAL_ID minus the ADR alternative, and nothing else', () => {
    expect(INTERNAL_ID.source.replace('|ADR-[0-9]{3}', '')).toBe(RECORD_ID.source)
    expect(INTERNAL_ID.flags).toBe(RECORD_ID.flags)
  })

  test('does not take an ADR id', () => {
    expect(RECORD_ID.test('ADR-035')).toBe(false)
    expect(RECORD_ID.test('DEC-012')).toBe(true)
  })
})
