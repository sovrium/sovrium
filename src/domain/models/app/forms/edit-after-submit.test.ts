/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FormEditAfterSubmitSchema } from './edit-after-submit'

describe('FormEditAfterSubmitSchema', () => {
  test('accepts a window in minutes, hours or days', () => {
    for (const window of ['30m', '24h', '7d']) {
      expect(Schema.decodeSync(FormEditAfterSubmitSchema)({ window }).window).toBe(window)
    }
  })

  test('requires a window', () => {
    expect(() => Schema.decodeUnknownSync(FormEditAfterSubmitSchema)({})).toThrow()
  })

  test('rejects a window with no unit or an unknown unit', () => {
    for (const window of ['24', '1w', 'forever', '-1d']) {
      expect(() => Schema.decodeSync(FormEditAfterSubmitSchema)({ window })).toThrow()
    }
  })
})
