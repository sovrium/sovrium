/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  DataProtectionBlockedError,
  isDataProtectionBlockedError,
} from './data-protection-blocked-error'

describe('DataProtectionBlockedError', () => {
  test('carries the field and the detector, and narrows by tag', () => {
    const error = new DataProtectionBlockedError([
      {
        field: 'notes',
        detector: 'card-number',
        message: 'The value of "notes" looks like a card number.',
      },
    ])
    expect(error._tag).toBe('DataProtectionBlockedError')
    expect(error.message).toContain('notes')
    expect(isDataProtectionBlockedError(error)).toBe(true)
    expect(isDataProtectionBlockedError({ _tag: 'DataProtectionBlockedError' })).toBe(true)
    expect(isDataProtectionBlockedError(new Error('x'))).toBe(false)
  })
})
