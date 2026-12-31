/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { floodProtectionConfidentialRefusal } from './flood-protection-validation'

describe('floodProtectionConfidentialRefusal', () => {
  test('either key alone is accepted', () => {
    expect(floodProtectionConfidentialRefusal({ name: 'a', confidential: true })).toBe(true)
    expect(
      floodProtectionConfidentialRefusal({ name: 'a', concurrency: { floodProtection: {} } })
    ).toBe(true)
  })

  test('both together are refused, naming both keys', () => {
    const refusal = floodProtectionConfidentialRefusal({
      name: 'file-lead',
      confidential: true,
      concurrency: { floodProtection: { runs: 3 } },
    })
    expect(refusal).toContain('floodProtection')
    expect(refusal).toContain('confidential')
  })
})
