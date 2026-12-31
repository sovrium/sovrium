/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { MAGIC_LINK_LIFETIME_MINUTES } from './magic-link-lifetime-service'

describe('MAGIC_LINK_LIFETIME_MINUTES', () => {
  test('a magic link lives 15 minutes', () => {
    expect(MAGIC_LINK_LIFETIME_MINUTES).toBe(15)
  })

  test('is a whole number of minutes the mail can state, and no more than an hour in a mailbox', () => {
    expect(Number.isSafeInteger(MAGIC_LINK_LIFETIME_MINUTES)).toBe(true)
    expect(MAGIC_LINK_LIFETIME_MINUTES).toBeLessThanOrEqual(60)
  })
})
