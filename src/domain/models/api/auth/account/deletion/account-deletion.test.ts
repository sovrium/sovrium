/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { accountDeleteRequestSchema, accountPendingErasureResponseSchema } from './account-deletion'

describe('accountDeleteRequestSchema', () => {
  test('decodes a confirmation and a cancellation', () => {
    expect(Schema.decodeSync(accountDeleteRequestSchema)({ confirm: true })).toEqual({
      confirm: true,
    })
    expect(Schema.decodeSync(accountDeleteRequestSchema)({ cancel: true })).toEqual({
      cancel: true,
    })
  })

  test('refuses a body that is neither', () => {
    expect(() => Schema.decodeUnknownSync(accountDeleteRequestSchema)({ confirm: false })).toThrow()
  })
})

describe('accountPendingErasureResponseSchema', () => {
  test('decodes one scheduled erasure', () => {
    const decoded = Schema.decodeSync(accountPendingErasureResponseSchema)({
      items: [
        {
          id: 'u-1',
          email: 'ines.moreau@atelier-nord.example',
          scheduledErasureAt: '2026-11-23T09:00:00.000Z',
          requestedAt: '2026-11-16T09:00:00.000Z',
          gracePeriodDays: 7,
        },
      ],
    })
    expect(decoded.items).toHaveLength(1)
  })
})
