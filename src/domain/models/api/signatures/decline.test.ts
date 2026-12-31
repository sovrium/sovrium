/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { declineRequestSchema, MAX_DECLINE_REASON_LENGTH } from './decline'

describe('declineRequestSchema', () => {
  test('takes an optional reason up to its limit', () => {
    expect(Schema.decodeSync(declineRequestSchema)({})).toEqual({})
    expect(Schema.decodeSync(declineRequestSchema)({ reason: 'Wrong salary.' }).reason).toBe(
      'Wrong salary.'
    )
    expect(() =>
      Schema.decodeSync(declineRequestSchema)({
        reason: 'x'.repeat(MAX_DECLINE_REASON_LENGTH + 1),
      })
    ).toThrow()
  })
})
