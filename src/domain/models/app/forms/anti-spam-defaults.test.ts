/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FORM_RATE_LIMIT } from './anti-spam-defaults'

describe('FORM_RATE_LIMIT', () => {
  test('is 10 per address and 1000 per form over a 60-second window', () => {
    expect(FORM_RATE_LIMIT).toEqual({ perIp: 10, perForm: 1000, windowSeconds: 60 })
  })

  test('lets one address use only a share of a form, so a flood from one address never closes it', () => {
    expect(FORM_RATE_LIMIT.perForm).toBeGreaterThan(FORM_RATE_LIMIT.perIp)
  })
})
