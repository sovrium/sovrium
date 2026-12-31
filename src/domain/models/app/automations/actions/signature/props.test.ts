/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { signatureFlowProp } from './props'

describe('signatureFlowProp', () => {
  test('refuses an empty flow name', () => {
    expect(() => Schema.decodeSync(signatureFlowProp)('')).toThrow()
    expect(Schema.decodeSync(signatureFlowProp)('nda')).toBe('nda')
  })
})
