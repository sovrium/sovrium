/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_PROPOSALS_MAX_PER_FIELD, resolveProposalCeiling } from './ai-proposal-ceiling'

describe('resolveProposalCeiling', () => {
  test('unset, a field keeps at most 10,000 proposals waiting', () => {
    expect(DEFAULT_PROPOSALS_MAX_PER_FIELD).toBe(10_000)
    expect(resolveProposalCeiling({})).toBe(10_000)
  })

  test('a positive integer replaces the default', () => {
    expect(resolveProposalCeiling({ AI_PROPOSALS_MAX_PER_FIELD: '1' })).toBe(1)
    expect(resolveProposalCeiling({ AI_PROPOSALS_MAX_PER_FIELD: ' 250 ' })).toBe(250)
  })

  test('zero, a negative, a fraction or text keeps the default', () => {
    for (const raw of ['0', '-3', '2.5', 'many', '']) {
      expect(resolveProposalCeiling({ AI_PROPOSALS_MAX_PER_FIELD: raw })).toBe(10_000)
    }
  })
})
